import React, { useEffect, useMemo, useState } from 'react';
import { Button, Card, Tag, Typography, Empty, Tooltip, App, Space, theme, Image } from 'antd';
import { DeleteOutlined, EditOutlined, PayCircleOutlined, StarOutlined } from '@ant-design/icons';
import { softDeleteDietRecord } from '../../../commands/wellness';
import { getDB, DB_UPDATED_EVENT } from '../../../services/db';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import type { DietRecord } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import {
  FEELING_ICON_NAMES,
  FEELING_LABELS,
  MEAL_ICON_NAMES,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../../constants/diet';
import { GeneratedIcon } from '../../../components/generated-icons/GeneratedIcon';
import { IconLabel } from '../../../components/generated-icons/IconLabel';

const { Text } = Typography;

interface DietTimelineProps {
  date: string; // YYYY-MM-DD
  onEditRecord?: (record: DietRecord) => void;
  onFavoriteRecord?: (record: DietRecord) => void;
}

const DietTimeline: React.FC<DietTimelineProps> = ({
  date,
  onEditRecord,
  onFavoriteRecord,
}) => {
  const [records, setRecords] = useState<DietRecord[]>([]);
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const ENTRY_GAP = 24;
  const authorizedImageUrls = useAuthorizedLocalMediaUrls(records.map((record) => record.image));

  const iconStyle = useMemo(() => ({
    background: token.colorBgContainer,
    borderRadius: '50%',
    padding: 4,
    boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`,
  }), [token.colorBgContainer, token.colorBorderSecondary]);

  const applyRecords = (nextRecords: DietRecord[]) => {
    const dayRecords = nextRecords
      .filter(r => r.date === date && !r.deletedAt)
      .sort((a, b) => a.time.localeCompare(b.time));
    setRecords(dayRecords);
  };

  const fetchRecords = async () => {
    try {
      const db = await getDB();
      applyRecords(db.dietRecords || []);
    } catch (error) {
      console.error('Failed to fetch diet records:', error);
    }
  };

  useEffect(() => {
    fetchRecords();
    
    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.key === 'dietRecords') {
        if (Array.isArray(detail.value)) {
          applyRecords(detail.value);
          return;
        }

        fetchRecords();
      }
    };
    
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [date]);

  const handleDelete = (id: string) => {
    modal.confirm({
      title: '确认删除',
      content: '确定要删除这条饮食记录吗？',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await softDeleteDietRecord(id);
          message.success('已删除');
        } catch (error) {
          message.error('删除失败');
        }
      },
    });
  };

  if (records.length === 0) {
    return (
      <Empty 
        image={Empty.PRESENTED_IMAGE_SIMPLE} 
        description="今天还没有记录哦，快去吃点好吃的吧！" 
        style={{ margin: '40px 0' }}
      />
    );
  }

  return (
    <>
      <div style={{ marginTop: 20 }}>
        {records.map((record, index) => {
          const icons = record.icons && record.icons.length > 0
            ? record.icons
            : (record.icon ? [record.icon] : []);
          const feelingIconName = record.feeling ? FEELING_ICON_NAMES[record.feeling] : undefined;
          const feelingLabel = record.feeling ? (FEELING_LABELS[record.feeling] || record.feeling) : '';
          const isFirst = index === 0;
          const isLast = index === records.length - 1;

          return (
            <div
              key={record.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '36px minmax(0, 1fr)',
                columnGap: 14,
                alignItems: 'stretch',
                marginBottom: ENTRY_GAP,
              }}
            >
              <div style={{ position: 'relative', minHeight: 72, overflow: 'visible' }}>
                <div
                  style={{
                    position: 'absolute',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    top: isFirst ? 0 : -ENTRY_GAP / 2,
                    bottom: isLast ? 0 : -ENTRY_GAP / 2,
                    width: 2,
                    background: token.colorBorderSecondary,
                    borderRadius: 2,
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: 28,
                    transform: 'translate(-50%, -50%)',
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: token.colorPrimary,
                    border: `2px solid ${token.colorBgContainer}`,
                    boxShadow: `0 0 0 1px ${token.colorPrimary}`,
                  }}
                />
              </div>

              <Card
                hoverable
                size="small"
                style={{
                  borderRadius: 16,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  background: token.colorBgContainer,
                  overflow: 'hidden',
                }}
                styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
              >
                {record.image ? (
                  <Image
                    src={authorizedImageUrls[index] || undefined}
                    alt={record.name}
                    style={{ width: '100%', maxHeight: 220, objectFit: 'cover', display: 'block' }}
                    styles={{ root: { width: '100%' } }}
                  />
                ) : null}

                <div
                  style={{
                    padding: '14px 16px 0',
                    minWidth: 0,
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                    <Text
                      strong
                      style={{
                        fontSize: 20,
                        lineHeight: 1.2,
                        flex: 1,
                        minWidth: 0,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {record.name}
                    </Text>
                    <Text
                      type="secondary"
                      style={{
                        fontSize: 14,
                        background: token.colorBgLayout,
                        padding: '2px 8px',
                        borderRadius: 999,
                        flexShrink: 0,
                      }}
                    >
                      {record.time}
                    </Text>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8, maxHeight: 42, overflow: 'hidden' }}>
                    {record.tags.map(tag => (
                      <Tag key={tag} style={{ margin: 0, fontSize: 12, padding: '0 6px' }}>
                        {TAG_LABELS[tag] || tag}
                      </Tag>
                    ))}
                  </div>

                  <div style={{ minHeight: 40, display: 'flex', alignItems: 'center', marginTop: 10, flexShrink: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'flex-start', width: '100%' }}>
                      {icons.length > 0 ? (
                        <div style={{ display: 'flex' }}>
                          {icons.map((icon, idx) => {
                            const IconComp = ICON_MAP[icon];
                            if (!IconComp) return null;
                            return (
                              <div
                                key={`${icon}-${idx}`}
                                style={{
                                  ...iconStyle,
                                  marginLeft: idx === 0 ? 0 : -6,
                                  zIndex: icons.length - idx,
                                }}
                              >
                                <IconComp size={24} color={token.colorPrimary} />
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div />
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ padding: '0 16px 12px', flexShrink: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingTop: 8,
                      borderTop: `1px solid ${token.colorSplit}`,
                    }}
                  >
                    <Space size={8}>
                      {feelingIconName ? (
                        <GeneratedIcon
                          name={feelingIconName}
                          size={20}
                          label={feelingLabel}
                          decorative
                        />
                      ) : null}
                      <Text type="secondary" style={{ fontSize: 14, lineHeight: 1.2 }}>
                        {feelingLabel}
                      </Text>
                    </Space>
                    <Space size={12}>
                      {record.cost !== undefined && record.cost !== null && (
                        <Space size={4} style={{ color: '#f59e0b' }}>
                          <PayCircleOutlined />
                          <Text style={{ color: '#f59e0b', fontWeight: 500 }}>{record.cost}</Text>
                        </Space>
                      )}
                      <Text type="secondary" style={{ fontSize: 14, lineHeight: 1.2 }}>
                        <IconLabel
                          name={MEAL_ICON_NAMES[record.type]}
                          label={MEAL_LABELS[record.type] || record.type}
                          size={14}
                        />
                      </Text>
                    </Space>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      marginTop: 8,
                      paddingTop: 8,
                      borderTop: `1px solid ${token.colorSplit}`,
                    }}
                  >
                    <Tooltip title="编辑">
                      <Button
                        data-testid={`diet-timeline-edit-${record.id}`}
                        size="small"
                        type="text"
                        icon={<EditOutlined />}
                        onClick={() => onEditRecord?.(record)}
                      />
                    </Tooltip>
                    <Space size={4}>
                      <Tooltip title="收藏为常吃">
                        <Button
                          data-testid={`diet-timeline-favorite-${record.id}`}
                          size="small"
                          type="text"
                          icon={<StarOutlined />}
                          onClick={() => onFavoriteRecord?.(record)}
                        />
                      </Tooltip>
                      <Tooltip title="删除">
                        <Button
                          data-testid={`diet-timeline-delete-${record.id}`}
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => handleDelete(record.id)}
                        />
                      </Tooltip>
                    </Space>
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>
    </>
  );
};

export default DietTimeline;
