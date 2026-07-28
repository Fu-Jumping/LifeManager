import React, { useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Empty,
  Input,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  CheckOutlined,
  CloseOutlined,
  StarOutlined,
} from '@ant-design/icons';
import {
  markDietFavoriteUsed,
  saveDietFavorite,
  softDeleteDietFavorite,
} from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import type { DietFavorite } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import { FEELING_LABELS, TAG_LABELS } from '../../../constants/diet';

const { Text } = Typography;

interface DietFavoritesPanelProps {
  date?: string;
  activeFavoriteId?: string | null;
  onApplyFavorite: (favorite: DietFavorite) => void;
}

const sortFavorites = (favorites: DietFavorite[]) =>
  [...favorites].sort((left, right) => {
    const leftUsedAt = left.lastUsedAt ?? '';
    const rightUsedAt = right.lastUsedAt ?? '';

    if (leftUsedAt !== rightUsedAt) {
      return rightUsedAt.localeCompare(leftUsedAt);
    }

    if (left.updatedAt !== right.updatedAt) {
      return right.updatedAt.localeCompare(left.updatedAt);
    }

    return left.name.localeCompare(right.name, 'zh-CN');
  });

const DietFavoritesPanel: React.FC<DietFavoritesPanelProps> = ({
  activeFavoriteId,
  onApplyFavorite,
}) => {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [favorites, setFavorites] = useState<DietFavorite[]>([]);
  const [editingFavoriteId, setEditingFavoriteId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const favoritesScrollbar = useTransientScrollbar();

  const fetchFavorites = async () => {
    try {
      const db = await getDB();
      setFavorites(sortFavorites((db.dietFavorites ?? []).filter(isActiveSyncEntity)));
    } catch (error) {
      console.error('Failed to fetch diet favorites:', error);
    }
  };

  useEffect(() => {
    void fetchFavorites();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.key === 'dietFavorites') {
        void fetchFavorites();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, []);

  const beginRename = (favorite: DietFavorite) => {
    setEditingFavoriteId(favorite.id);
    setRenameValue(favorite.name);
  };

  const handleApplyFavorite = (favorite: DietFavorite) => {
    onApplyFavorite(favorite);
    void markDietFavoriteUsed(favorite.id).catch((error) => {
      console.error('Failed to mark diet favorite used:', error);
    });
  };

  const handleRenameFavorite = async (favorite: DietFavorite) => {
    const nextName = renameValue.trim();
    if (!nextName) {
      message.warning('请输入常吃名称');
      return;
    }

    try {
      setRenaming(true);
      await saveDietFavorite({
        ...favorite,
        name: nextName,
      });
      message.success('常吃已重命名');
      setEditingFavoriteId(null);
      setRenameValue('');
    } catch (error) {
      console.error('Failed to rename diet favorite:', error);
      message.error('重命名失败');
    } finally {
      setRenaming(false);
    }
  };

  const iconPreviewStyle = useMemo(() => ({
    background: token.colorBgContainer,
    borderRadius: '50%',
    padding: 4,
    boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`,
  }), [token.colorBgContainer, token.colorBorderSecondary]);

  return (
    <Card
      className="diet-favorites-panel-card"
      styles={{ body: { padding: 16 } }}
      style={{
        borderRadius: 20,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgContainer,
      }}
      title={(
        <Space size={8} className="diet-favorites-panel-card__title" data-testid="diet-favorites-panel-title">
          <StarOutlined />
          <span>常吃列表</span>
        </Space>
      )}
      extra={
        <Text
          type="secondary"
          className="diet-favorites-panel-card__meta"
          style={{ fontSize: 12 }}
        >
          长期复用
        </Text>
      }
    >
      {favorites.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="还没有常吃，先收藏一顿喜欢的吧。"
        />
      ) : (
        <div
          data-testid="diet-favorites-scroll"
          className={`diet-favorites-panel-list ${favoritesScrollbar.scrollbarClassName}`}
          onScroll={favoritesScrollbar.handleScroll}
        >
          {favorites.map((favorite) => {
            const isActive = activeFavoriteId === favorite.id;
            return (
              <div
                key={favorite.id}
                style={{
                  border: `1px solid ${isActive ? token.colorPrimary : token.colorBorderSecondary}`,
                  borderRadius: 16,
                  padding: 12,
                  background: isActive ? token.colorPrimaryBg : token.colorBgLayout,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {editingFavoriteId === favorite.id ? (
                      <Space.Compact style={{ width: '100%' }}>
                        <Input
                          value={renameValue}
                          maxLength={40}
                          onChange={(event) => setRenameValue(event.target.value)}
                          onPressEnter={() => void handleRenameFavorite(favorite)}
                        />
                        <Button
                          icon={<CheckOutlined />}
                          loading={renaming}
                          onClick={() => void handleRenameFavorite(favorite)}
                        />
                        <Button
                          icon={<CloseOutlined />}
                          onClick={() => {
                            setEditingFavoriteId(null);
                            setRenameValue('');
                          }}
                        />
                      </Space.Compact>
                    ) : (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Space size={8} wrap>
                          <Text strong style={{ fontSize: 16 }}>
                            {favorite.name}
                          </Text>
                          {favorite.lastUsedAt ? (
                            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                              最近用过
                            </Tag>
                          ) : null}
                        </Space>

                        {favorite.icons.length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {favorite.icons.map((iconName, index) => {
                              const IconComponent = ICON_MAP[iconName];
                              if (!IconComponent) {
                                return null;
                              }

                              return (
                                <div
                                  key={`${favorite.id}-${iconName}-${index}`}
                                  style={iconPreviewStyle}
                                >
                                  <IconComponent size={18} color={token.colorPrimary} />
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        {favorite.tags.length > 0 ? (
                          <Space size={[4, 4]} wrap>
                            {favorite.tags.map((tag) => (
                              <Tag key={`${favorite.id}-${tag}`} style={{ marginInlineEnd: 0 }}>
                                {TAG_LABELS[tag] ?? tag}
                              </Tag>
                            ))}
                          </Space>
                        ) : null}

                        {favorite.feeling ? (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {FEELING_LABELS[favorite.feeling] ?? favorite.feeling}
                          </Text>
                        ) : null}
                      </Space>
                    )}
                  </div>

                  {editingFavoriteId !== favorite.id ? (
                    <Space orientation="vertical" size={4}>
                      <Button
                        type={isActive ? 'primary' : 'default'}
                        size="small"
                        onClick={() => handleApplyFavorite(favorite)}
                      >
                        填入
                      </Button>
                      <Space size={4}>
                        <Tooltip title="重命名">
                          <Button
                            aria-label="重命名常吃"
                            size="small"
                            type="text"
                            icon={<EditOutlined />}
                            onClick={() => beginRename(favorite)}
                          />
                        </Tooltip>
                        <Tooltip title="删除常吃">
                          <Button
                            aria-label="删除常吃"
                            size="small"
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => {
                              void softDeleteDietFavorite(favorite.id)
                                .then((result) => {
                                  if (result.changed) {
                                    message.success('已移出常吃');
                                  }
                                })
                                .catch((error) => {
                                  console.error('Failed to delete diet favorite:', error);
                                  message.error('删除常吃失败');
                                });
                            }}
                          />
                        </Tooltip>
                      </Space>
                    </Space>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

export default DietFavoritesPanel;
