import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  Form,
  Image,
  InputNumber,
  Popover,
  Select,
  TimePicker,
} from 'antd';
import dayjs from 'dayjs';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { v4 as uuidv4 } from 'uuid';
import {
  isDietFavoriteDuplicateNameError,
  markDietFavoriteUsed,
  normalizeFavoriteNameKey,
  saveDietFavorite,
  saveDietRecord,
} from '../../../commands/wellness';
import {
  DEFAULT_MEAL_TIMES,
  DIET_ICON_LABEL_MAP,
  DIET_IMAGE_FALLBACK_URL,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../../data/dietIcons';
import { paperFloatingPanelClassNames } from '../../../components/paper';
import { DSButton, DSInput, DSTag, FigmaIcon } from '../../../components/design-system';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { useAuthorizedLocalMediaUrl } from '../../../services/mediaAuthorization';
import type { DietFavorite, DietFeeling, DietRecord, FoodSource, MealType } from '../../../types';
import { isActiveSyncEntity, isSoftDeleted } from '../../../utils/syncFilters';
import { ICON_MAP } from '../../../utils/icons';
import { isLogicalToday } from '../../../utils/logicalDate';
import { MAX_DIET_COST, resolveDietFavoriteIcons } from '../../../shared/expandedSyncNormalization';
import { filePathToLifeManagerFileUrl, isEphemeralBlobUrl } from '../../../utils/urlUtils';
import {
  compressMealImageFileToJpegDataUrl,
  saveManagedMealImage,
} from '../../../services/mediaStorage';
import { useHealthToast } from '../../HealthRecord/components/HealthToastContext';
import { FavoritePopoverContent } from './DietFavoriteViews';
import useDietFavorites, { inferMealTypeByHour } from './useDietFavorites';

/* 饮食录入条（原型 .diet-composer / .composer-*，13884-14008 + JS 32265-32411）。
   单行名称 + Enter 快速提交 + 常吃(N) 浮层触发 + 主提交钮；展开区收纳既有全部字段
   （餐次 / 时间 / 感受 / 标签 / 花费 / 餐盘图标 / 照片，决策 H-7）。AntD 表单与保存逻辑保留：
   保存仍走 saveDietRecord，等真实持久化成功后才反馈成功。 */

/* 感受六档保留既有真实数据档位（决策 H-2）；小图标按原型（截图对比 #8）移除，只留文字。 */
const FEELING_OPTIONS: { value: DietFeeling; label: string }[] = [
  { value: 'hungry', label: '没饱' },
  { value: 'perfect', label: '正好' },
  { value: 'full', label: '饱了' },
  { value: 'stuffed', label: '吃撑' },
  { value: 'greasy', label: '难吃' },
  { value: 'light', label: '好吃' },
];

const MEAL_TYPE_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

const TAG_OPTIONS = Object.entries(TAG_LABELS).map(([value, label]) => ({
  value: value as FoodSource,
  label,
}));

const resolveTimeValue = (value?: string) => {
  if (!value) {
    return dayjs();
  }

  const parsed = dayjs(value, 'HH:mm', true);
  return parsed.isValid() ? parsed : dayjs();
};

interface DietQuickEntryCardProps {
  date: string;
  dayStartHour?: number;
  todayText?: string;
  editingRecord?: DietRecord | null;
  activeFavorite?: DietFavorite | null;
  onSaved?: (record: DietRecord) => void;
  onFavoriteSaved?: (favorite: DietFavorite) => void;
  onApplyFavorite?: (favorite: DietFavorite) => void;
  onCancelEdit?: () => void;
  onClearFavorite?: () => void;
  /** 骨架行预填信号：把缺失餐次与默认时间带回录入条（原型 data-fill-slot 行为）。 */
  prefilledSlot?: { mealType: MealType; time: string; nonce: number } | null;
}

/** 餐次四选 chips（Form.Item 受控适配器；onPick 供默认时间联动）。 */
const TypeChipsField: React.FC<{
  value?: MealType;
  onChange?: (value: MealType) => void;
  onPick?: (value: MealType) => void;
}> = ({ value, onChange, onPick }) => (
  <div className="chip-set" role="group" aria-label="餐次" data-testid="diet-type-chips">
    {MEAL_TYPE_ORDER.map((mealType) => {
      const active = value === mealType;
      return (
        <button
          key={mealType}
          type="button"
          className={`chip${active ? ' is-on' : ''}`}
          aria-pressed={active}
          data-testid={`diet-type-chip-${mealType}`}
          onClick={() => {
            onChange?.(mealType);
            onPick?.(mealType);
          }}
        >
          {MEAL_LABELS[mealType] || mealType}
        </button>
      );
    })}
  </div>
);

/** 感受六选 chips，单选可反选（Form.Item 受控适配器）。 */
const FeelingChipsField: React.FC<{
  value?: DietFeeling;
  onChange?: (value: DietFeeling | undefined) => void;
}> = ({ value, onChange }) => (
  <div className="chip-set" role="group" aria-label="餐后感受" data-testid="diet-quick-entry-feeling-switch">
    {FEELING_OPTIONS.map((option) => {
      const active = value === option.value;
      return (
        <button
          key={option.value}
          type="button"
          className={`chip${active ? ' is-on' : ''}`}
          aria-pressed={active}
          data-testid={`diet-feeling-chip-${option.value}`}
          onClick={() => onChange?.(active ? undefined : option.value)}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);

const DietQuickEntryCard: React.FC<DietQuickEntryCardProps> = ({
  date,
  dayStartHour: dayStartHourProp,
  todayText: todayTextProp,
  editingRecord,
  activeFavorite,
  onSaved,
  onFavoriteSaved,
  onApplyFavorite,
  onCancelEdit,
  onClearFavorite,
  prefilledSlot,
}) => {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { showToast } = useHealthToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const savingRecordRef = useRef(false);
  const savingFavoriteRef = useRef(false);
  const activeBlobUrlRef = useRef<string | null>(null);
  const pendingLocalImagePathRef = useRef<string | null>(null);
  const selectingImageRef = useRef(false);
  const [selectingImage, setSelectingImage] = useState(false);
  const skipNextFavoriteHydrateIdRef = useRef<string | null>(null);
  const activeDateRef = useRef(date);
  activeDateRef.current = date;
  const editingRecordIdRef = useRef<string | null>(editingRecord?.id ?? null);
  editingRecordIdRef.current = editingRecord?.id ?? null;
  const entrySessionGenRef = useRef(0);
  const hasUserChangedTimeRef = useRef(false);
  const hasAutoMealTimeRef = useRef(false);
  const hasUserChangedTypeRef = useRef(false);
  const hasAutoFavoriteTypeRef = useRef(false);
  const hasPrefilledSlotRef = useRef(false);
  const wasEditingRef = useRef(false);
  const latestMealTypesRef = useRef<Map<string, MealType>>(new Map());
  const [imagePath, setImagePath] = useState<string | undefined>(undefined);
  const [selectedIcons, setSelectedIcons] = useState<string[]>([]);
  const [iconPickerExpanded, setIconPickerExpanded] = useState(false);
  const [prefillActive, setPrefillActive] = useState(false);
  const [savingRecord, setSavingRecord] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [favPopoverOpen, setFavPopoverOpen] = useState(false);
  const [internalActiveFavorite, setInternalActiveFavorite] = useState<DietFavorite | null>(null);
  const effectiveActiveFavorite = activeFavorite ?? internalActiveFavorite;
  const authorizedImageUrl = useAuthorizedLocalMediaUrl(imagePath);
  const iconPickerScrollbar = useTransientScrollbar();
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
  const timePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };

  const revokeActiveBlobUrl = (nextUrl?: string) => {
    if (
      activeBlobUrlRef.current
      && activeBlobUrlRef.current !== nextUrl
      && typeof URL.revokeObjectURL === 'function'
    ) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  };

  useEffect(() => {
    revokeActiveBlobUrl(imagePath);
  }, [imagePath]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeActiveBlobUrl();
    };
  }, []);

  const favoritesApi = useDietFavorites({
    quickLogDate: date,
    dayStartHour: dayStartHourProp,
    todayText: todayTextProp,
    onApplyFavorite: (favorite) => {
      entrySessionGenRef.current += 1;
      setFavPopoverOpen(false);
      skipNextFavoriteHydrateIdRef.current = null;
      if (editingRecord) {
        hasUserChangedTimeRef.current = false;
        hasAutoMealTimeRef.current = false;
        hasUserChangedTypeRef.current = false;
        hasAutoFavoriteTypeRef.current = false;
        hasPrefilledSlotRef.current = false;
      }
      onCancelEdit?.();
      if (onApplyFavorite) {
        onApplyFavorite(favorite);
      } else {
        setInternalActiveFavorite({ ...favorite });
      }
      form.setFieldsValue({
        name: favorite.name,
        tags: favorite.tags,
        feeling: favorite.feeling,
        cost: undefined,
      });
      setSelectedIcons(resolveDietFavoriteIcons(favorite));
      pendingLocalImagePathRef.current = null;
      setImagePath(undefined);
      setIconPickerExpanded(false);
      inputRef.current?.focus();
    },
    showToast,
  });
  latestMealTypesRef.current = favoritesApi.latestMealTypes;

  useEffect(() => {
    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (detail?.key && detail.key !== 'dietFavorites') {
        return;
      }
      setInternalActiveFavorite((current) => {
        if (!current) {
          return null;
        }
        const source = Array.isArray(detail?.value)
          ? (detail.value as DietFavorite[])
          : favoritesApi.favorites;
        const matched = source.find(
          (favorite) => favorite.id === current.id && isActiveSyncEntity(favorite),
        );
        if (!matched) {
          return null;
        }
        const contentChanged =
          matched.name !== current.name
          || matched.feeling !== current.feeling
          || JSON.stringify(resolveDietFavoriteIcons(matched)) !== JSON.stringify(resolveDietFavoriteIcons(current))
          || JSON.stringify(matched.tags ?? []) !== JSON.stringify(current.tags ?? []);
        return contentChanged ? matched : current;
      });
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [favoritesApi.favorites]);

  const [isFocusedWithin, setIsFocusedWithin] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [tagsSelectOpen, setTagsSelectOpen] = useState(false);
  const [timeEdited, setTimeEdited] = useState(false);
  const nameValue = Form.useWatch('name', form) ?? '';
  const tagsValue = Form.useWatch('tags', form) as FoodSource[] | undefined;
  const costValue = Form.useWatch('cost', form) as number | null | undefined;
  const hasNonEmptyTags = Array.isArray(tagsValue) && tagsValue.length > 0;
  const hasNonEmptyCost = typeof costValue === 'number' && Number.isFinite(costValue);
  const isComposerOpen =
    Boolean(String(nameValue).trim())
    || isFocusedWithin
    || timePickerOpen
    || tagsSelectOpen
    || timeEdited
    || hasNonEmptyTags
    || hasNonEmptyCost
    || Boolean(editingRecord)
    || Boolean(effectiveActiveFavorite)
    || prefillActive
    || iconPickerExpanded
    || Boolean(imagePath)
    || selectedIcons.length > 0;

  const applyCreateDefaults = useCallback(() => {
    entrySessionGenRef.current += 1;
    hasUserChangedTimeRef.current = false;
    hasAutoMealTimeRef.current = false;
    hasUserChangedTypeRef.current = false;
    hasAutoFavoriteTypeRef.current = false;
    hasPrefilledSlotRef.current = false;
    setTimePickerOpen(false);
    setTagsSelectOpen(false);
    setTimeEdited(false);
    const now = dayjs();
    form.setFieldsValue({
      time: now,
      type: inferMealTypeByHour(now.hour()),
      name: '',
      tags: [],
      feeling: 'perfect' as DietFeeling,
      cost: undefined,
    });
    pendingLocalImagePathRef.current = null;
    setImagePath(undefined);
    setSelectedIcons([]);
    setIconPickerExpanded(false);
    setPrefillActive(false);
  }, [form]);

  useEffect(() => {
    entrySessionGenRef.current += 1;
  }, [date, editingRecord?.id]);

  useEffect(() => {
    if (editingRecord) {
      wasEditingRef.current = true;
      hasUserChangedTimeRef.current = true;
      hasAutoMealTimeRef.current = false;
      hasUserChangedTypeRef.current = true;
      hasAutoFavoriteTypeRef.current = false;
      hasPrefilledSlotRef.current = false;
      skipNextFavoriteHydrateIdRef.current = null;
      setTimePickerOpen(false);
      setTagsSelectOpen(false);
      setFavPopoverOpen(false);
      setTimeEdited(false);
      setIconPickerExpanded(false);
      setPrefillActive(false);
      setInternalActiveFavorite(null);
      form.setFieldsValue({
        time: resolveTimeValue(editingRecord.time),
        type: editingRecord.type,
        name: editingRecord.name,
        tags: editingRecord.tags,
        feeling: editingRecord.feeling,
        cost: editingRecord.cost,
      });
      setSelectedIcons(
        editingRecord.icons && editingRecord.icons.length > 0
          ? editingRecord.icons
          : (editingRecord.icon ? [editingRecord.icon] : []),
      );
      pendingLocalImagePathRef.current = null;
      setImagePath(editingRecord.image);
      inputRef.current?.focus();
      return;
    }

    if (effectiveActiveFavorite) {
      if (wasEditingRef.current) {
        wasEditingRef.current = false;
        hasUserChangedTimeRef.current = false;
        hasAutoMealTimeRef.current = false;
        hasUserChangedTypeRef.current = false;
        hasAutoFavoriteTypeRef.current = false;
        hasPrefilledSlotRef.current = false;
      }
      if (skipNextFavoriteHydrateIdRef.current === effectiveActiveFavorite.id) {
        skipNextFavoriteHydrateIdRef.current = null;
        return;
      }
      setTimePickerOpen(false);
      setTagsSelectOpen(false);
      setFavPopoverOpen(false);
      setTimeEdited(false);
      setIconPickerExpanded(false);
      const keepTime = hasPrefilledSlotRef.current || hasUserChangedTimeRef.current || hasAutoMealTimeRef.current;
      const keepType = hasPrefilledSlotRef.current || hasUserChangedTypeRef.current;
      const currentTime = form.getFieldValue('time');
      const currentType = form.getFieldValue('type');
      const latestType =
        latestMealTypesRef.current.get(normalizeFavoriteNameKey(effectiveActiveFavorite.name))
        ?? latestMealTypesRef.current.get(effectiveActiveFavorite.name);
      const fallbackType = latestType ?? inferMealTypeByHour(dayjs().hour());
      if (!keepType && latestType) {
        // LM-020: 区分「常吃自动带出餐次」与「用户手选餐次」，连续点选不同常吃时应切到新常吃餐次
        hasAutoFavoriteTypeRef.current = true;
      } else if (!keepType) {
        hasAutoFavoriteTypeRef.current = false;
      }
      form.setFieldsValue({
        time: keepTime && currentTime ? currentTime : resolveTimeValue(),
        type: keepType && currentType ? currentType : fallbackType,
        name: effectiveActiveFavorite.name,
        tags: effectiveActiveFavorite.tags,
        feeling: effectiveActiveFavorite.feeling,
        cost: undefined,
      });
      setSelectedIcons(resolveDietFavoriteIcons(effectiveActiveFavorite));
      pendingLocalImagePathRef.current = null;
      setImagePath(undefined);
      inputRef.current?.focus();
      return;
    }

    wasEditingRef.current = false;
    applyCreateDefaults();
  }, [applyCreateDefaults, date, editingRecord, effectiveActiveFavorite, form]);

  const prefilledSlotRef = useRef(prefilledSlot);
  prefilledSlotRef.current = prefilledSlot;
  const prefilledNonce = prefilledSlot?.nonce;

  // 骨架行点击：预填缺失餐次与默认时间并聚焦（原型 JS 32413-32425）。
  useEffect(() => {
    const slot = prefilledSlotRef.current;
    if (!slot || prefilledNonce === undefined) return;
    hasPrefilledSlotRef.current = true;
    hasUserChangedTypeRef.current = true;
    hasUserChangedTimeRef.current = true;
    form.setFieldsValue({
      type: slot.mealType,
      time: resolveTimeValue(slot.time),
    });
    setPrefillActive(true);
    setIconPickerExpanded(false);
    inputRef.current?.focus();
  }, [form, prefilledNonce]);

  const handleToggleIcon = useCallback((iconId: string) => {
    setSelectedIcons((previous) => {
      if (previous.includes(iconId)) {
        return previous.filter((item) => item !== iconId);
      }

      if (previous.length >= 5) {
        message.warning('最多选择 5 个餐盘图标');
        return previous;
      }

      return [...previous, iconId];
    });
  }, [message]);

  const selectedIconPreview = useMemo(() => (
    <div className="composer-selected-icons">
      {selectedIcons.length > 0 ? (
        selectedIcons.map((iconName, index) => {
          const IconComponent = ICON_MAP[iconName];
          if (!IconComponent) {
            return null;
          }
          const iconLabel = DIET_ICON_LABEL_MAP[iconName] ?? iconName;

          return (
            <button
              key={`${iconName}-${index}`}
              type="button"
              className="composer-selected-icon"
              aria-label={`移除食物图标 ${iconLabel}`}
              title={`点击移除 ${iconLabel}`}
              onClick={() => handleToggleIcon(iconName)}
            >
              <IconComponent size={16} color="currentColor" />
              <span className="composer-selected-icon__remove" aria-hidden="true">×</span>
            </button>
          );
        })
      ) : (
        <span className="composer-icon-empty">暂未选择可视化食物</span>
      )}
    </div>
  ), [handleToggleIcon, selectedIcons]);

  const handleSelectImage = async () => {
    if (selectingImageRef.current) return;
    const capturedDate = date;
    const capturedEditingId = editingRecord?.id ?? null;
    const capturedGen = entrySessionGenRef.current;
    const isSameEntryContext = () =>
      mountedRef.current
      && activeDateRef.current === capturedDate
      && editingRecordIdRef.current === capturedEditingId
      && entrySessionGenRef.current === capturedGen;

    if (window.electronAPI?.selectMedia) {
      selectingImageRef.current = true;
      setSelectingImage(true);
      try {
        const result = await window.electronAPI.selectMedia({ kind: 'background' });
        if (!isSameEntryContext()) return;
        if (!result.canceled && result.filePaths.length > 0) {
          const selectedPath = String(result.filePaths[0] ?? '').trim();
          const previewUrl = selectedPath ? filePathToLifeManagerFileUrl(selectedPath) : '';
          if (!selectedPath || !previewUrl || isEphemeralBlobUrl(previewUrl)) {
            message.error('图片地址无效，无法保存');
            return;
          }
          pendingLocalImagePathRef.current = selectedPath;
          setImagePath(previewUrl);
        }
      } catch (error) {
        console.error('Failed to select image:', error);
        if (mountedRef.current) {
          message.error(error instanceof Error && error.message.trim() ? error.message : '选择图片失败');
        }
      } finally {
        selectingImageRef.current = false;
        if (mountedRef.current) {
          setSelectingImage(false);
        }
      }
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (event) => {
      if (!isSameEntryContext()) return;
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      selectingImageRef.current = true;
      setSelectingImage(true);
      try {
        const dataUrl = await compressMealImageFileToJpegDataUrl(file);
        if (!isSameEntryContext() || isEphemeralBlobUrl(dataUrl)) return;
        revokeActiveBlobUrl();
        pendingLocalImagePathRef.current = null;
        setImagePath(dataUrl);
      } catch (error) {
        console.error('Failed to process browser meal image:', error);
        if (mountedRef.current) {
          message.error(error instanceof Error && error.message.trim() ? error.message : '图片处理失败');
        }
      } finally {
        selectingImageRef.current = false;
        if (mountedRef.current) {
          setSelectingImage(false);
        }
      }
    };
    input.click();
  };

  const resetCreateFlow = () => {
    entrySessionGenRef.current += 1;
    skipNextFavoriteHydrateIdRef.current = null;
    setInternalActiveFavorite(null);
    applyCreateDefaults();
    onCancelEdit?.();
    onClearFavorite?.();
  };

  const handleMealTypeChange = (mealType: MealType) => {
    hasUserChangedTypeRef.current = true;
    hasAutoFavoriteTypeRef.current = false;
    if (editingRecord || hasUserChangedTimeRef.current || hasPrefilledSlotRef.current) {
      return;
    }
    const defaultTime = DEFAULT_MEAL_TIMES[mealType];
    if (defaultTime) {
      form.setFieldValue('time', dayjs(defaultTime, 'HH:mm'));
      hasAutoMealTimeRef.current = true;
    }
  };

  const handleSubmit = async (values: {
    time?: dayjs.Dayjs;
    type?: MealType;
    name?: string;
    tags?: FoodSource[];
    feeling?: DietFeeling;
    cost?: number | null;
  }) => {
    if (savingRecordRef.current || selectingImageRef.current) {
      return;
    }

    const trimmedName = String(values.name ?? '').trim();
    if (!trimmedName) {
      message.warning('请输入这顿饭的名称');
      inputRef.current?.focus();
      return;
    }

    const now = dayjs();
    const isToday = todayTextProp !== undefined
      ? date === todayTextProp
      : isLogicalToday(date, favoritesApi.dayStartHour, now);
    const useLiveClock =
      !editingRecord
      && isToday
      && !hasPrefilledSlotRef.current
      && !hasUserChangedTimeRef.current
      && !hasAutoMealTimeRef.current;
    const useLiveType = (
      !editingRecord
      && isToday
      && !hasPrefilledSlotRef.current
      && !hasUserChangedTypeRef.current
      && !hasAutoFavoriteTypeRef.current
    );
    const timeText = useLiveClock
      ? now.format('HH:mm')
      : (values.time && typeof values.time.format === 'function'
        ? values.time.format('HH:mm')
        : now.format('HH:mm'));
    const mealType = useLiveType
      ? inferMealTypeByHour(now.hour())
      : (values.type ?? inferMealTypeByHour(now.hour()));
    const normalizedCost = typeof values.cost === 'number' && Number.isFinite(values.cost)
      ? values.cost
      : undefined;

    savingRecordRef.current = true;
    setSavingRecord(true);
    const capturedGen = entrySessionGenRef.current;
    try {
      const nowIso = new Date().toISOString();
      let persistedImage = imagePath && !isEphemeralBlobUrl(imagePath) ? imagePath : undefined;
      const pendingSourcePath = pendingLocalImagePathRef.current;
      if (pendingSourcePath && persistedImage && !persistedImage.startsWith('data:')) {
        const managedUrl = await saveManagedMealImage(pendingSourcePath);
        if (!managedUrl || isEphemeralBlobUrl(managedUrl)) {
          message.error('图片地址无效，无法保存');
          return;
        }
        persistedImage = managedUrl;
      }
      const record: DietRecord = {
        id: editingRecord?.id ?? uuidv4(),
        date: editingRecord?.date ?? date,
        time: timeText,
        type: mealType,
        name: trimmedName,
        image: persistedImage,
        icons: selectedIcons,
        icon: selectedIcons[0],
        tags: values.tags ?? [],
        feeling: values.feeling,
        cost: normalizedCost,
        createdAt: editingRecord?.createdAt ?? nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      const usedFavoriteId = !editingRecord ? effectiveActiveFavorite?.id : undefined;
      const result = editingRecord
        ? await saveDietRecord(record, nowIso, { rejectIfDeleted: true })
        : await saveDietRecord(record, nowIso);
      if (usedFavoriteId) {
        void markDietFavoriteUsed(usedFavoriteId).catch((usedError) => {
          console.error('Failed to mark diet favorite used:', usedError);
        });
      }
      if (mountedRef.current) {
        showToast(editingRecord ? '已更新这条饮食记录' : `已记入${MEAL_LABELS[mealType] || mealType} · ${record.time}`);
      }
      if (mountedRef.current && entrySessionGenRef.current === capturedGen) {
        resetCreateFlow();
        onSaved?.(result.record);
      }
    } catch (error) {
      console.error('Failed to save diet record:', error);
      if (mountedRef.current) {
        message.error('保存记录失败');
      }
    } finally {
      savingRecordRef.current = false;
      if (mountedRef.current) {
        setSavingRecord(false);
      }
    }
  };

  const handleSaveFavorite = async () => {
    if (savingFavoriteRef.current) {
      return;
    }

    const capturedGen = entrySessionGenRef.current;
    savingFavoriteRef.current = true;
    setSavingFavorite(true);
    try {
      const values = await form.validateFields(['name']).catch(() => null);
      if (!values || !mountedRef.current || entrySessionGenRef.current !== capturedGen) {
        return;
      }

      const trimmedName = String(values.name ?? '').trim();
      const targetKey = normalizeFavoriteNameKey(trimmedName);
      if (!targetKey) {
        message.warning('请输入常吃名称');
        return;
      }

      const db = await getDB();
      if (!mountedRef.current || entrySessionGenRef.current !== capturedGen) {
        return;
      }
      const activeId = effectiveActiveFavorite?.id;
      const hasDuplicateInState = favoritesApi.favorites.some(
        (favorite) =>
          favorite.id !== activeId
          && !isSoftDeleted(favorite.deletedAt)
          && normalizeFavoriteNameKey(favorite.name) === targetKey,
      );
      const hasDuplicateInDb = (db.dietFavorites ?? []).some(
        (favorite) =>
          favorite.id !== activeId
          && !isSoftDeleted(favorite.deletedAt)
          && normalizeFavoriteNameKey(favorite.name) === targetKey,
      );
      if (hasDuplicateInState || hasDuplicateInDb) {
        showToast('这道菜已经在常吃列表里了');
        return;
      }

      const nowIso = new Date().toISOString();
      const favorite: DietFavorite = {
        id: effectiveActiveFavorite?.id ?? uuidv4(),
        name: trimmedName,
        icons: selectedIcons,
        tags: form.getFieldValue('tags') ?? [],
        feeling: form.getFieldValue('feeling'),
        createdAt: effectiveActiveFavorite?.createdAt ?? nowIso,
        updatedAt: effectiveActiveFavorite?.updatedAt ?? nowIso,
        deletedAt: null,
        lastUsedAt: effectiveActiveFavorite?.lastUsedAt ?? null,
      };

      const isUpdatingExistingFavorite = Boolean(effectiveActiveFavorite?.id);
      if (effectiveActiveFavorite?.id) {
        skipNextFavoriteHydrateIdRef.current = effectiveActiveFavorite.id;
      }

      const result = effectiveActiveFavorite
        ? await saveDietFavorite(favorite, nowIso, { rejectIfDeleted: true, rejectIfDuplicateName: true })
        : await saveDietFavorite(favorite, nowIso, { rejectIfDuplicateName: true });
      if (mountedRef.current) {
        message.success(effectiveActiveFavorite ? '常吃已更新' : '已保存到常吃');
      }
      if (!mountedRef.current || entrySessionGenRef.current !== capturedGen) {
        skipNextFavoriteHydrateIdRef.current = null;
        return;
      }
      if (!isUpdatingExistingFavorite) {
        skipNextFavoriteHydrateIdRef.current = result.record.id;
      }
      if (!onFavoriteSaved) {
        setInternalActiveFavorite((current) => {
          if (
            current
            && current.id === result.record.id
            && current.updatedAt === result.record.updatedAt
            && current.name === result.record.name
            && current.feeling === result.record.feeling
            && JSON.stringify(resolveDietFavoriteIcons(current)) === JSON.stringify(resolveDietFavoriteIcons(result.record))
            && JSON.stringify(current.tags ?? []) === JSON.stringify(result.record.tags ?? [])
          ) {
            return current;
          }
          return result.record;
        });
      }
      onFavoriteSaved?.(result.record);
    } catch (error) {
      skipNextFavoriteHydrateIdRef.current = null;
      if (!mountedRef.current) {
        return;
      }
      if (isDietFavoriteDuplicateNameError(error)) {
        showToast('这道菜已经在常吃列表里了');
        return;
      }
      console.error('Failed to save diet favorite:', error);
      message.error('保存常吃失败');
    } finally {
      savingFavoriteRef.current = false;
      if (mountedRef.current) {
        setSavingFavorite(false);
      }
    }
  };

  return (
    <section
      className={`diet-composer${isComposerOpen ? ' is-open' : ''}`}
      data-testid="diet-quick-entry-card"
      aria-label={editingRecord ? '编辑这顿饭' : '记录一餐'}
      onFocus={() => setIsFocusedWithin(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsFocusedWithin(false);
        }
      }}
    >
      <Form
        form={form}
        layout="vertical"
        className="diet-quick-entry-form"
        onFinish={(values) => void handleSubmit(values)}
      >
        <div className="composer-row">
          <span className="composer-emoji" aria-hidden="true">
            <FigmaIcon name="utensils" size={18} className="i" aria-hidden={true} />
          </span>
          <Form.Item name="name" className="composer-name-field">
            <DSInput
              ref={inputRef}
              className="composer-input diet-quick-entry-name-input"
              wrapperClassName="composer-input-wrap"
              autoComplete="off"
              placeholder="记录这一餐吃了什么…（按 Enter 快速记入）"
              aria-label="这一餐吃了什么"
              maxLength={60}
              onKeyDown={(event) => {
                // Enter 快速记入（原型 JS 32365-32371；输入法组合中不触发）。
                if (isImeComposingEvent(event)) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (savingRecordRef.current || selectingImageRef.current) return;
                  form.submit();
                }
              }}
            />
          </Form.Item>

          <Popover
            open={favPopoverOpen}
            onOpenChange={(open) => {
              setFavPopoverOpen(open);
              if (!open) {
                favoritesApi.cancelRename();
              }
            }}
            trigger="click"
            placement="bottomRight"
            rootClassName={paperFloatingPanelClassNames.dropdown}
            content={(
              <FavoritePopoverContent
                api={favoritesApi}
                onAfterAction={() => setFavPopoverOpen(false)}
                onClose={() => {
                  setFavPopoverOpen(false);
                  favoritesApi.cancelRename();
                }}
              />
            )}
          >
            <button
              type="button"
              className="composer-fav-trigger"
              id="fav-manage-trigger"
              data-testid="fav-manage-trigger"
              title="从常吃菜谱快速点选或管理"
              aria-haspopup="dialog"
              aria-expanded={favPopoverOpen}
            >
              <FigmaIcon name="star" size={14} className="i" aria-hidden={true} />
              <span>常吃 ({favoritesApi.favoriteCount})</span>
            </button>
          </Popover>

          <DSButton
            className="diet-submit-btn"
            id="diet-submit-btn"
            data-testid="diet-submit-btn"
            htmlType="submit"
            loading={savingRecord}
            disabled={selectingImage}
          >
            {editingRecord ? '保存修改' : '记入饮食'}
          </DSButton>
        </div>

        <div className="composer-detail" id="diet-composer-detail" aria-hidden={!isComposerOpen}>
          <div className="composer-detail__inner">
            <div className="chip-field">
              <span className="chip-field__label">餐次</span>
              <Form.Item name="type" noStyle>
                <TypeChipsField onPick={handleMealTypeChange} />
              </Form.Item>
            </div>

            <div className="chip-field">
              <span className="chip-field__label">时间</span>
              <Form.Item name="time" noStyle>
                <TimePicker
                  format="HH:mm"
                  className="diet-time-picker"
                  classNames={timePickerClassNames}
                  aria-label="用餐时间"
                  allowClear={false}
                  onOpenChange={setTimePickerOpen}
                  onChange={() => {
                    hasUserChangedTimeRef.current = true;
                    hasAutoMealTimeRef.current = false;
                    setTimeEdited(true);
                  }}
                />
              </Form.Item>
            </div>

            <div className="chip-field">
              <span className="chip-field__label">餐后感受</span>
              <Form.Item name="feeling" noStyle>
                <FeelingChipsField />
              </Form.Item>
            </div>

            <div className="chip-field">
              <span className="chip-field__label">标签</span>
              <Form.Item name="tags" noStyle>
                <Select
                  mode="multiple"
                  allowClear
                  placeholder="选择标签"
                  options={TAG_OPTIONS}
                  className="composer-ant-select"
                  classNames={selectClassNames}
                  aria-label="这顿饭的标签"
                  onOpenChange={setTagsSelectOpen}
                />
              </Form.Item>
            </div>

            <div className="chip-field">
              <span className="chip-field__label">花费</span>
              <Form.Item name="cost" noStyle>
                <InputNumber
                  min={0}
                  max={MAX_DIET_COST}
                  precision={2}
                  placeholder="选填"
                  className="composer-ant-input-number"
                  aria-label="花费"
                />
              </Form.Item>
            </div>

            <div className="composer-actions">
              {editingRecord ? (
                <DSButton
                  size="sm"
                  mode="outlined"
                  intent="solid"
                  onClick={() => {
                    resetCreateFlow();
                  }}
                >
                  取消编辑
                </DSButton>
              ) : null}
              <DSButton
                size="sm"
                mode="outlined"
                intent="solid"
                data-testid="diet-save-fav"
                onClick={() => void handleSaveFavorite()}
                loading={savingFavorite}
                disabled={savingFavorite}
              >
                ☆ {effectiveActiveFavorite ? '更新常吃' : '存为常吃'}
              </DSButton>
              <DSButton
                size="sm"
                mode="outlined"
                intent="solid"
                onClick={() => resetCreateFlow()}
              >
                清空
              </DSButton>
            </div>

            <div className="composer-extra-section">
              <div className="composer-extra-section__head">
                <span>餐盘 / 可视化食物</span>
                {editingRecord || effectiveActiveFavorite ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {editingRecord ? (
                      <>
                        <DSTag size="sm">编辑中</DSTag>
                        <DSTag size="sm" data-testid="diet-editing-date-hint">
                          归属日期 · {editingRecord.date}
                        </DSTag>
                      </>
                    ) : (
                      <DSTag size="sm">来自常吃</DSTag>
                    )}
                  </span>
                ) : null}
              </div>
              {selectedIconPreview}
              <DSButton
                mode="outlined"
                intent="solid"
                className="composer-block-btn"
                aria-expanded={iconPickerExpanded}
                onClick={() => setIconPickerExpanded((previous) => !previous)}
                data-testid="diet-icon-picker-toggle"
              >
                {iconPickerExpanded ? '收起餐盘选择' : '展开餐盘选择'}
              </DSButton>
              {iconPickerExpanded ? (
                <div
                  data-testid="diet-icon-picker-scroll-container"
                  className={`${iconPickerScrollbar.scrollbarClassName} diet-icon-picker-scroll composer-icon-scroll`}
                  onScroll={iconPickerScrollbar.handleScroll}
                >
                  {DIET_ICON_CATEGORIES.map((category) => (
                    <div key={category.id}>
                      <span className="composer-icon-category">{category.name}</span>
                      <div className="composer-icon-grid">
                        {category.icons.map((icon) => {
                          const IconComponent = ICON_MAP[icon.id];
                          if (!IconComponent) {
                            return null;
                          }

                          const selected = selectedIcons.includes(icon.id);
                          return (
                            <button
                              key={icon.id}
                              type="button"
                              className={`composer-icon-tile${selected ? ' is-on' : ''}`}
                              aria-pressed={selected}
                              onClick={() => handleToggleIcon(icon.id)}
                            >
                              <IconComponent size={20} color="currentColor" />
                              <span>{icon.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="composer-extra-section">
              <div className="composer-extra-section__head">
                <span>照片</span>
              </div>
              {imagePath ? (
                <div className="composer-photo-preview">
                  <Image
                    src={authorizedImageUrl || undefined}
                    fallback={DIET_IMAGE_FALLBACK_URL}
                    alt="餐食照片预览"
                    style={{ width: '100%', maxHeight: 200, objectFit: 'cover', display: 'block' }}
                  />
                  <DSButton
                    size="sm"
                    iconOnly
                    intent="danger"
                    className="composer-photo-remove"
                    icon={<FigmaIcon name="trash" size={13} className="i" aria-hidden={true} />}
                    onClick={() => {
                      pendingLocalImagePathRef.current = null;
                      setImagePath(undefined);
                    }}
                    aria-label="移除照片"
                  />
                </div>
              ) : (
                <DSButton
                  mode="outlined"
                  intent="solid"
                  loading={selectingImage}
                  disabled={selectingImage}
                  icon={<FigmaIcon name="camera" size={14} className="i" aria-hidden={true} />}
                  onClick={() => void handleSelectImage()}
                  data-testid="diet-photo-select"
                >
                  添加照片
                </DSButton>
              )}
            </div>
          </div>
        </div>
      </Form>
    </section>
  );
};

export default DietQuickEntryCard;
