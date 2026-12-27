import React, { useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import type { DietFavorite } from '../../../types';
import { normalizeFavoriteNameKey } from '../../../commands/wellness';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { FEELING_LABELS, MEAL_LABELS, TAG_LABELS } from '../../../constants/diet';
import { DSButton, DSGhostButton, DSInput, DSTag, FigmaIcon } from '../../../components/design-system';
import { mealPeriodOf } from '../../HealthRecord/components/healthMetrics';
import { MealPeriodIcon } from '../../HealthRecord/components/healthPrototypeIcons';
import type useDietFavorites from './useDietFavorites';

/* 常吃菜谱的两个视图（原型 fav popover 14492-14673 + 快记带 14676-14752）。
   行操作：填入 / + 记一笔 / 重命名（hover 显现，决策 H-8）/ 删除（二次确认在视图层，决策 H-6）。 */

type DietFavoritesApi = ReturnType<typeof useDietFavorites>;

interface FavoriteRowSharedProps {
  api: DietFavoritesApi;
  onAfterAction?: () => void;
  onClose?: () => void;
}

/* 常吃的餐次展示：真实 DietFavorite 无餐次字段（不加同步字段），从最近一次同名真实饮食记录
   派生（api.latestMealTypes）；无记录时回退原型对未知餐次的四角星（原型 mealPeriodMeta fallback）。 */
const resolveFavoriteMealType = (api: DietFavoritesApi, favorite: DietFavorite) =>
  api.latestMealTypes.get(normalizeFavoriteNameKey(favorite.name))
  ?? api.latestMealTypes.get(favorite.name);

const favoritePeriod = (api: DietFavoritesApi, favorite: DietFavorite) =>
  mealPeriodOf(resolveFavoriteMealType(api, favorite) ?? 'snack');

const favoriteTypeLabel = (api: DietFavoritesApi, favorite: DietFavorite): string => {
  const mealType = resolveFavoriteMealType(api, favorite);
  return mealType ? (MEAL_LABELS[mealType] ?? mealType) : '餐食';
};

/** 快记带 meta（原型 32237：[fav.type, fav.feeling, fav.source] 过滤后 join(' · ')）。 */
const buildFavoriteMeta = (api: DietFavoritesApi, favorite: DietFavorite): string => {
  const parts: string[] = [];
  const mealType = resolveFavoriteMealType(api, favorite);
  if (mealType) parts.push(MEAL_LABELS[mealType] ?? mealType);
  if (favorite.feeling) parts.push(FEELING_LABELS[favorite.feeling] ?? favorite.feeling);
  const firstSourceTag = (favorite.tags ?? []).find((tag) => TAG_LABELS[tag]);
  if (firstSourceTag) parts.push(TAG_LABELS[firstSourceTag] ?? firstSourceTag);
  return parts.filter(Boolean).join(' · ');
};

/** 删除二次确认（决策 H-6）：确认后才软删、取消不删。 */
const confirmRemoveFavorite = (
  api: { removeFavorite: (favorite: DietFavorite) => Promise<void> },
  favorite: DietFavorite,
  modal: { confirm: (config: Record<string, unknown>) => { destroy?: () => void } | void },
  confirmOpenRef: React.MutableRefObject<boolean>,
  confirmHandleRef: React.MutableRefObject<{ destroy?: () => void } | null>,
) => {
  if (confirmOpenRef.current) return;
  confirmOpenRef.current = true;
  const handle = modal.confirm({
    title: '确认删除',
    content: `确定要移出常吃「${favorite.name}」吗？`,
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      try {
        await api.removeFavorite(favorite);
      } finally {
        confirmOpenRef.current = false;
        confirmHandleRef.current = null;
      }
    },
    onCancel: () => {
      confirmOpenRef.current = false;
      confirmHandleRef.current = null;
    },
    afterClose: () => {
      confirmOpenRef.current = false;
      confirmHandleRef.current = null;
    },
  });
  confirmHandleRef.current = handle ?? null;
};

/** 常吃管理浮层内容（原型 #fav-manage-popover）。 */
export const FavoritePopoverContent: React.FC<FavoriteRowSharedProps> = ({ api, onAfterAction, onClose }) => {
  const { modal } = App.useApp();
  const [addValue, setAddValue] = useState('');
  const removeConfirmOpenRef = useRef(false);
  const removeConfirmHandleRef = useRef<{ destroy?: () => void } | null>(null);

  useEffect(() => () => {
    removeConfirmHandleRef.current?.destroy?.();
    removeConfirmHandleRef.current = null;
    removeConfirmOpenRef.current = false;
  }, []);

  const submitAdd = async () => {
    const added = await api.addFavorite(addValue);
    if (added) {
      setAddValue('');
    }
  };

  const cancelRenameRef = useRef(api.cancelRename);
  useEffect(() => {
    cancelRenameRef.current = api.cancelRename;
  }, [api.cancelRename]);
  const isRenaming = Boolean(api.renamingId);
  useEffect(() => {
    if (!isRenaming) return undefined;
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeComposingEvent(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelRenameRef.current();
    };
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => window.removeEventListener('keydown', handleCaptureEsc, true);
  }, [isRenaming]);

  return (
    <div className="fav-manage-popover" data-testid="fav-manage-popover">
      <div className="fav-pop-head">
        <strong>常吃菜谱（{api.favorites.length}）</strong>
        {onClose ? (
          <DSGhostButton
            size="sm"
            iconOnly
            id="fav-pop-close"
            data-testid="fav-pop-close"
            className="fav-pop-close"
            aria-label="关闭"
            title="关闭"
            icon={<FigmaIcon name="close" size={12} className="i" aria-hidden={true} />}
            onClick={onClose}
          />
        ) : null}
      </div>
      <div className="fav-list" data-testid="fav-pop-list">
        {api.favorites.length ? api.favorites.map((favorite) => (
          api.renamingId === favorite.id ? (
            <div className="fav-rename-row" key={favorite.id}>
              <DSInput
                size="sm"
                wrapperClassName="fav-rename-row__input"
                value={api.renameValue}
                maxLength={60}
                autoFocus
                aria-label="重命名常吃"
                onChange={(event) => api.setRenameValue(event.target.value)}
                onPressEnter={() => void api.commitRename(favorite)}
                onKeyDown={(event) => {
                  if (isImeComposingEvent(event)) return;
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    api.cancelRename();
                  }
                }}
              />
              <DSButton
                size="sm"
                iconOnly
                loading={api.renaming}
                aria-label="保存常吃名称"
                icon={<FigmaIcon name="check" size={13} className="i" aria-hidden={true} />}
                onClick={() => void api.commitRename(favorite)}
              />
              <DSGhostButton
                size="sm"
                iconOnly
                aria-label="取消重命名"
                icon={<FigmaIcon name="close" size={13} className="i" aria-hidden={true} />}
                onClick={api.cancelRename}
              />
            </div>
          ) : (
            <div className="fav-row" key={favorite.id} data-fav-id={favorite.id}>
              <button
                type="button"
                className="fav-main"
                title="填入输入框"
                onClick={() => {
                  api.applyFavorite(favorite);
                  onAfterAction?.();
                }}
              >
                <span className="fav-period-icon" title={favoriteTypeLabel(api, favorite)}>
                  <MealPeriodIcon period={favoritePeriod(api, favorite)} size={15} />
                </span>
                <span className="fav-name">
                  <span className="fav-name__text">{favorite.name}</span>
                  {favorite.lastUsedAt ? (
                    <DSTag size="sm">最近用过</DSTag>
                  ) : null}
                </span>
                <span className="fav-type">{favoriteTypeLabel(api, favorite)}</span>
              </button>
              <div className="fav-actions">
                <button
                  type="button"
                  className="fav-quick"
                  data-testid={`fav-quick-log-${favorite.id}`}
                  onClick={() => {
                    void api.quickLogFavorite(favorite);
                    onAfterAction?.();
                  }}
                >
                  + 记一笔
                </button>
                <button
                  type="button"
                  className="fav-rename"
                  aria-label="重命名常吃"
                  data-testid={`fav-rename-${favorite.id}`}
                  onClick={() => api.beginRename(favorite)}
                >
                  <FigmaIcon name="edit" size={13} className="i" aria-hidden={true} />
                </button>
                <button
                  type="button"
                  className="fav-del"
                  aria-label={`移除 ${favorite.name}`}
                  data-testid={`fav-remove-${favorite.id}`}
                  onClick={() => confirmRemoveFavorite(api, favorite, modal, removeConfirmOpenRef, removeConfirmHandleRef)}
                >
                  ×
                </button>
              </div>
            </div>
          )
        )) : (
          <p className="fav-empty-note">还没有常吃菜谱，在下方添加一道吧。</p>
        )}
      </div>
      <div className="fav-add__form">
        <input
          type="text"
          value={addValue}
          maxLength={60}
          placeholder="新增常吃菜名，如：番茄鸡蛋面"
          aria-label="新增常吃菜名"
          autoComplete="off"
          onChange={(event) => setAddValue(event.target.value)}
          onKeyDown={(event) => {
            if (isImeComposingEvent(event)) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              void submitAdd();
            }
          }}
        />
        <button
          type="button"
          className="health-btn health-btn--primary health-btn--xs"
          data-testid="fav-add-confirm"
          onClick={() => void submitAdd()}
        >
          添加
        </button>
      </div>
    </div>
  );
};

/** 常吃快记带（横向圆胶囊形态：点主体填入输入框，点尾部 + 一键记入当日）。 */
export const DietFavoriteBandRows: React.FC<FavoriteRowSharedProps> = ({ api }) => {
  if (api.favorites.length === 0) {
    return (
      <p className="diet-fav-empty-note" data-testid="diet-fav-band-empty">
        还没有常吃菜谱，点右上角「管理」添加常用餐食。
      </p>
    );
  }

  return (
    <div className="diet-fav-rows" data-testid="diet-fav-band-rows">
      {api.favorites.map((favorite) => {
        const typeLabel = favoriteTypeLabel(api, favorite);
        const fullMeta = `${buildFavoriteMeta(api, favorite) || typeLabel}${favorite.lastUsedAt ? ' · 最近用过' : ''}`;
        return (
          <div className="diet-fav-item" key={favorite.id} data-fav-id={favorite.id}>
            <button
              type="button"
              className="diet-fav-item__fill"
              title={`填入上方输入框 · ${fullMeta}`}
              aria-label={`填入 ${favorite.name}（${fullMeta}）`}
              onClick={() => api.applyFavorite(favorite)}
            >
              <span className="fav-period-icon" title={typeLabel}>
                <MealPeriodIcon period={favoritePeriod(api, favorite)} size={14} />
              </span>
              <span className="diet-fav-item__name">{favorite.name}</span>
              <span className="diet-fav-item__meta">{typeLabel}</span>
            </button>
            <button
              type="button"
              className="fav-quick"
              data-testid={`diet-fav-band-log-${favorite.id}`}
              title={`按当前时间记入「${favorite.name}」`}
              aria-label={`记一笔 ${favorite.name}`}
              onClick={() => void api.quickLogFavorite(favorite)}
            >
              +
            </button>
          </div>
        );
      })}
    </div>
  );
};

/** 快记带区块头星形（原型 32229 内联星形 SVG 的复用位，切到注册表 star）。 */
export const DietFavStarGlyph: React.FC = () => (
  <FigmaIcon name="star" size={18} className="i" aria-hidden={true} />
);
