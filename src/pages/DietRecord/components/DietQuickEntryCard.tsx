import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Collapse,
  Form,
  Image,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Tag,
  TimePicker,
  Typography,
  theme,
} from 'antd';
import type { InputRef } from 'antd';
import {
  CameraOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  StarOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { v4 as uuidv4 } from 'uuid';
import {
  saveDietFavorite,
  saveDietRecord,
} from '../../../commands/wellness';
import {
  FEELING_ICON_NAMES,
  MEAL_ICON_NAMES,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../../data/dietIcons';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { useAuthorizedLocalMediaUrl } from '../../../services/mediaAuthorization';
import type { DietFavorite, DietFeeling, DietRecord, FoodSource, MealType } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import { filePathToLifeManagerFileUrl } from '../../../utils/urlUtils';
import { GeneratedIcon } from '../../../components/generated-icons/GeneratedIcon';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import type { GeneratedIconName } from '../../../assets/generated-icons/generatedIconManifest';

const { Text } = Typography;
dayjs.extend(customParseFormat);

interface DietQuickEntryCardProps {
  date: string;
  editingRecord?: DietRecord | null;
  activeFavorite?: DietFavorite | null;
  onSaved?: (record: DietRecord) => void;
  onFavoriteSaved?: (favorite: DietFavorite) => void;
  onCancelEdit?: () => void;
  onClearFavorite?: () => void;
  fieldScrollClassName?: string;
  fieldScrollTestId?: string;
  onFieldScroll?: React.UIEventHandler<HTMLDivElement>;
}

const requireFeelingIconName = (value: DietFeeling): GeneratedIconName => {
  const iconName = FEELING_ICON_NAMES[value];
  if (!iconName) {
    throw new Error(`Missing generated diet feeling icon: ${value}`);
  }
  return iconName;
};

const FEELING_OPTIONS: { value: DietFeeling; label: string; iconName: GeneratedIconName }[] = [
  { value: 'hungry', label: '没饱', iconName: requireFeelingIconName('hungry') },
  { value: 'perfect', label: '正好', iconName: requireFeelingIconName('perfect') },
  { value: 'full', label: '饱了', iconName: requireFeelingIconName('full') },
  { value: 'stuffed', label: '吃撑', iconName: requireFeelingIconName('stuffed') },
  { value: 'greasy', label: '难吃', iconName: requireFeelingIconName('greasy') },
  { value: 'light', label: '好吃', iconName: requireFeelingIconName('light') },
];

const MEAL_OPTIONS = Object.entries(MEAL_LABELS).map(([value, label]) => {
  const mealType = value as MealType;
  return {
    value: mealType,
    label: <IconLabel name={MEAL_ICON_NAMES[mealType]} label={label} size={14} />,
  };
});

const TAG_OPTIONS = Object.entries(TAG_LABELS).map(([value, label]) => ({
  value: value as FoodSource,
  label,
}));

const getDefaultMealType = (): MealType => {
  const hour = dayjs().hour();
  if (hour >= 5 && hour < 10) return 'breakfast';
  if (hour >= 10 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 21) return 'dinner';
  return 'snack';
};

const DEFAULT_MEAL_TIME_MAP: Partial<Record<MealType, string>> = {
  breakfast: '08:00',
  lunch: '12:00',
  dinner: '17:00',
};

const buildBaseDraft = () => ({
  time: dayjs(),
  type: getDefaultMealType(),
  name: '',
  tags: [] as FoodSource[],
  feeling: 'perfect' as DietFeeling,
  cost: undefined as number | undefined,
});

const resolveTimeValue = (value?: string) => {
  if (!value) {
    return dayjs();
  }

  const parsed = dayjs(value, 'HH:mm', true);
  return parsed.isValid() ? parsed : dayjs();
};

const DietQuickEntryCard: React.FC<DietQuickEntryCardProps> = ({
  date,
  editingRecord,
  activeFavorite,
  onSaved,
  onFavoriteSaved,
  onCancelEdit,
  onClearFavorite,
  fieldScrollClassName,
  fieldScrollTestId,
  onFieldScroll,
}) => {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const inputRef = useRef<InputRef | null>(null);
  const [imagePath, setImagePath] = useState<string | undefined>(undefined);
  const [selectedIcons, setSelectedIcons] = useState<string[]>([]);
  const [iconPickerExpanded, setIconPickerExpanded] = useState(false);
  const [savingRecord, setSavingRecord] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [successVisible, setSuccessVisible] = useState(false);
  const authorizedImageUrl = useAuthorizedLocalMediaUrl(imagePath);
  const iconPickerScrollbar = useTransientScrollbar();
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
  const timePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

  const applyCreateDefaults = () => {
    form.setFieldsValue(buildBaseDraft());
    setImagePath(undefined);
    setSelectedIcons([]);
  };

  useEffect(() => {
    setSuccessVisible(false);

    if (editingRecord) {
      form.setFieldsValue({
        time: resolveTimeValue(editingRecord.time),
        type: editingRecord.type,
        name: editingRecord.name,
        tags: editingRecord.tags,
        feeling: editingRecord.feeling ?? 'perfect',
        cost: editingRecord.cost,
      });
      setSelectedIcons(
        editingRecord.icons && editingRecord.icons.length > 0
          ? editingRecord.icons
          : (editingRecord.icon ? [editingRecord.icon] : []),
      );
      setImagePath(editingRecord.image);
      return;
    }

    if (activeFavorite) {
      const draft = buildBaseDraft();
      form.setFieldsValue({
        ...draft,
        name: activeFavorite.name,
        tags: activeFavorite.tags,
        feeling: activeFavorite.feeling ?? draft.feeling,
      });
      setSelectedIcons(activeFavorite.icons);
      setImagePath(undefined);
      return;
    }

    applyCreateDefaults();
  }, [activeFavorite, date, editingRecord, form]);

  const selectedIconPreview = useMemo(() => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {selectedIcons.length > 0 ? (
        selectedIcons.map((iconName, index) => {
          const IconComponent = ICON_MAP[iconName];
          if (!IconComponent) {
            return null;
          }

          return (
            <div
              key={`${iconName}-${index}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 36,
                height: 36,
                borderRadius: '50%',
                background: token.colorBgContainer,
                boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`,
              }}
            >
              <IconComponent size={20} color={token.colorPrimary} />
            </div>
          );
        })
      ) : (
        <Text type="secondary" style={{ fontSize: 12 }}>
          暂未选择可视化食物
        </Text>
      )}
    </div>
  ), [selectedIcons, token.colorBgContainer, token.colorBorderSecondary, token.colorPrimary]);

  const handleToggleIcon = (iconId: string) => {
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
  };

  const handleSelectImage = async () => {
    if (window.electronAPI?.selectMedia) {
      try {
        const result = await window.electronAPI.selectMedia({ kind: 'background' });
        if (!result.canceled && result.filePaths.length > 0) {
          setImagePath(filePathToLifeManagerFileUrl(result.filePaths[0]));
        }
      } catch (error) {
        console.error('Failed to select image:', error);
        message.error('选择图片失败');
      }
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (file) {
        setImagePath(URL.createObjectURL(file));
      }
    };
    input.click();
  };

  const resetCreateFlow = () => {
    applyCreateDefaults();
    onCancelEdit?.();
    onClearFavorite?.();
  };

  const handleMealTypeChange = (mealType: MealType) => {
    const defaultTime = DEFAULT_MEAL_TIME_MAP[mealType];
    if (!defaultTime) {
      return;
    }

    form.setFieldValue('time', dayjs(defaultTime, 'HH:mm'));
  };

  const handleSubmit = async (values: {
    time: dayjs.Dayjs;
    type: MealType;
    name: string;
    tags?: FoodSource[];
    feeling?: DietFeeling;
    cost?: number;
  }) => {
    const trimmedName = values.name.trim();
    if (!trimmedName) {
      message.warning('请输入这顿饭的名称');
      return;
    }

    try {
      setSavingRecord(true);
      const nowIso = new Date().toISOString();
      const record: DietRecord = {
        id: editingRecord?.id ?? uuidv4(),
        date,
        time: values.time.format('HH:mm'),
        type: values.type,
        name: trimmedName,
        image: imagePath,
        icons: selectedIcons,
        icon: selectedIcons[0],
        tags: values.tags ?? [],
        feeling: values.feeling,
        cost: values.cost,
        createdAt: editingRecord?.createdAt ?? nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      const result = await saveDietRecord(record);
      message.success(editingRecord ? '饮食记录已更新' : '饮食记录已保存');
      setSuccessVisible(true);
      resetCreateFlow();
      onSaved?.(result.record);
    } catch (error) {
      console.error('Failed to save diet record:', error);
      message.error('保存记录失败');
    } finally {
      setSavingRecord(false);
    }
  };

  const handleSaveFavorite = async () => {
    const values = await form.validateFields(['name']).catch(() => null);
    if (!values) {
      return;
    }

    const trimmedName = String(values.name ?? '').trim();
    if (!trimmedName) {
      message.warning('请输入常吃名称');
      return;
    }

    try {
      setSavingFavorite(true);
      const nowIso = new Date().toISOString();
      const favorite: DietFavorite = {
        id: activeFavorite?.id ?? uuidv4(),
        name: trimmedName,
        icons: selectedIcons,
        tags: form.getFieldValue('tags') ?? [],
        feeling: form.getFieldValue('feeling'),
        createdAt: activeFavorite?.createdAt ?? nowIso,
        updatedAt: activeFavorite?.updatedAt ?? nowIso,
        deletedAt: null,
        lastUsedAt: activeFavorite?.lastUsedAt ?? null,
      };

      const result = await saveDietFavorite(favorite);
      message.success(activeFavorite ? '常吃已更新' : '已保存到常吃');
      onFavoriteSaved?.(result.record);
    } catch (error) {
      console.error('Failed to save diet favorite:', error);
      message.error('保存常吃失败');
    } finally {
      setSavingFavorite(false);
    }
  };

  const contextTag = editingRecord
    ? <Tag color="gold">编辑中</Tag>
    : activeFavorite
      ? <Tag color="blue">来自常吃</Tag>
      : null;

  return (
    <Card
      className="diet-quick-entry-card"
      styles={{ body: { padding: 14 } }}
      style={{
        borderRadius: 20,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgContainer,
      }}
      title={(
        <Space size={8}>
          <span>{editingRecord ? '编辑这顿饭' : '快速记一餐'}</span>
          {contextTag}
        </Space>
      )}
      extra={
        editingRecord || activeFavorite ? (
          <Button
            size="small"
            type="text"
            onClick={() => {
              resetCreateFlow();
              setSuccessVisible(false);
            }}
          >
            返回新增
          </Button>
        ) : null
      }
    >
      <Form
        form={form}
        layout="vertical"
        className="diet-quick-entry-form"
        initialValues={buildBaseDraft()}
        onFinish={(values) => void handleSubmit(values)}
      >
        <div
          data-testid={fieldScrollTestId ?? 'diet-quick-entry-fields'}
          className={[
            'diet-quick-entry-fields',
            fieldScrollClassName,
          ].filter(Boolean).join(' ')}
          onScroll={onFieldScroll}
        >
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {successVisible ? (
              <Alert
                type="success"
                showIcon
                icon={<CheckCircleOutlined />}
                title="录入成功"
                description="表单已清空，可以继续补记下一餐。"
                action={(
                  <Button
                    size="small"
                    type="link"
                    onClick={() => {
                      setSuccessVisible(false);
                      inputRef.current?.focus();
                    }}
                  >
                    再录入一个
                  </Button>
                )}
              />
            ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Form.Item
              name="time"
              label="时间"
              rules={[{ required: true, message: '请选择时间' }]}
              style={{ marginBottom: 12 }}
            >
              <TimePicker format="HH:mm" style={{ width: '100%' }} classNames={timePickerClassNames} />
            </Form.Item>
            <Form.Item
              name="type"
              label="餐次"
              rules={[{ required: true, message: '请选择餐次' }]}
              style={{ marginBottom: 12 }}
            >
              <Select
                options={MEAL_OPTIONS}
                onChange={handleMealTypeChange}
                classNames={selectClassNames}
              />
            </Form.Item>
          </div>

          <Form.Item
            name="name"
            label="这顿吃了什么"
            rules={[{ required: true, message: '请输入这顿饭的名称' }]}
            style={{ marginBottom: 12 }}
          >
            <Input
              ref={inputRef}
              className="diet-quick-entry-name-input"
              allowClear
              placeholder="例如：食堂二楼黄焖鸡"
              maxLength={60}
            />
          </Form.Item>

          <Form.Item label="餐盘 / 可视化食物" style={{ marginBottom: 12 }}>
            <Space orientation="vertical" size={10} style={{ width: '100%' }}>
              {selectedIconPreview}
              <Button
                type="dashed"
                block
                onClick={() => setIconPickerExpanded((previous) => !previous)}
              >
                {iconPickerExpanded ? '收起餐盘选择' : '展开餐盘选择'}
              </Button>
              {iconPickerExpanded ? (
                <div
                  data-testid="diet-icon-picker-scroll-container"
                  className={`${iconPickerScrollbar.scrollbarClassName} greenhouse-modal-scroll-panel`}
                  onScroll={iconPickerScrollbar.handleScroll}
                  style={{
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: 16,
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    maxHeight: 276,
                    overflowY: 'auto',
                  }}
                >
                  {DIET_ICON_CATEGORIES.map((category) => (
                    <div key={category.id}>
                      <Text strong style={{ display: 'block', marginBottom: 6 }}>
                        {category.name}
                      </Text>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))',
                          gap: 6,
                        }}
                      >
                        {category.icons.map((icon) => {
                          const IconComponent = ICON_MAP[icon.id];
                          if (!IconComponent) {
                            return null;
                          }

                          const selected = selectedIcons.includes(icon.id);
                          return (
                            <Button
                              key={icon.id}
                              type="default"
                              onClick={() => handleToggleIcon(icon.id)}
                              style={{
                                height: 'auto',
                                padding: 8,
                                borderRadius: 12,
                                borderColor: selected ? token.colorPrimary : token.colorBorderSecondary,
                                background: selected ? token.colorPrimaryBg : token.colorBgContainer,
                              }}
                            >
                              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                                <IconComponent size={20} color={selected ? token.colorPrimary : token.colorText} />
                                <span
                                  style={{
                                    whiteSpace: 'normal',
                                    lineHeight: 1.2,
                                    fontSize: 11,
                                    color: token.colorTextSecondary,
                                  }}
                                >
                                  {icon.label}
                                </span>
                              </Space>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </Space>
          </Form.Item>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 132px', gap: 10 }}>
            <Form.Item name="tags" label="标签" style={{ marginBottom: 12 }}>
              <Select
                mode="multiple"
                allowClear
                placeholder="选择这顿饭的标签"
                options={TAG_OPTIONS}
                classNames={selectClassNames}
              />
            </Form.Item>

            <Form.Item name="cost" label="花费" style={{ marginBottom: 12 }}>
              <InputNumber
                min={0}
                precision={2}
                placeholder="选填"
                style={{ width: '100%' }}
              />
            </Form.Item>
          </div>

          <Form.Item name="feeling" label="吃完感觉" style={{ marginBottom: 12 }}>
            <Radio.Group style={{ width: '100%' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
                  gap: 6,
                }}
              >
                {FEELING_OPTIONS.map((option) => (
                  <Radio.Button
                    key={option.value}
                    value={option.value}
                    style={{
                      height: 'auto',
                      borderRadius: 12,
                      textAlign: 'center',
                      padding: '8px 4px',
                    }}
                  >
                    <GeneratedIcon
                      name={option.iconName}
                      size={18}
                      label={option.label}
                      decorative
                      style={{ marginBottom: 2 }}
                    />
                    <div style={{ fontSize: 11, lineHeight: 1.1 }}>{option.label}</div>
                  </Radio.Button>
                ))}
              </div>
            </Radio.Group>
          </Form.Item>

          <Collapse
            ghost
            items={[
              {
                key: 'media',
                label: '更多信息',
                children: (
                  <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                    {imagePath ? (
                      <div
                        style={{
                          position: 'relative',
                          borderRadius: 16,
                          overflow: 'hidden',
                          border: `1px solid ${token.colorBorderSecondary}`,
                        }}
                      >
                        <Image
                          src={authorizedImageUrl}
                          alt="diet-entry"
                          style={{ width: '100%', maxHeight: 220, objectFit: 'cover' }}
                        />
                        <Button
                          danger
                          type="primary"
                          shape="circle"
                          icon={<DeleteOutlined />}
                          onClick={() => setImagePath(undefined)}
                          style={{ position: 'absolute', top: 12, right: 12 }}
                        />
                      </div>
                    ) : (
                      <Button
                        type="dashed"
                        block
                        icon={<CameraOutlined />}
                        onClick={() => void handleSelectImage()}
                      >
                        添加照片
                      </Button>
                    )}
                  </Space>
                ),
              },
            ]}
          />
          </Space>
        </div>

          <div
            data-testid="diet-quick-entry-actions"
            className="diet-quick-entry-actions"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 12,
              marginTop: 14,
              flexWrap: 'wrap',
            }}
          >
            <Space wrap>
              <Button
                icon={<StarOutlined />}
                onClick={() => void handleSaveFavorite()}
                loading={savingFavorite}
              >
                {activeFavorite ? '更新常吃' : '保存到常吃'}
              </Button>
            </Space>

            <Space wrap>
              <Button
                onClick={() => {
                  resetCreateFlow();
                  setSuccessVisible(false);
                }}
              >
                清空
              </Button>
              <Button
                type="primary"
                htmlType="submit"
                loading={savingRecord}
              >
                {editingRecord ? '保存修改' : '保存记录'}
              </Button>
            </Space>
          </div>
      </Form>
    </Card>
  );
};

export default DietQuickEntryCard;
