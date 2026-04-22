import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Button, Card, Tag, Typography, Empty, Tooltip, Modal, App, Space, theme, Image } from 'antd';
import { DeleteOutlined, EditOutlined, PayCircleOutlined } from '@ant-design/icons';
import { softDeleteDietRecord } from '../../../commands/wellness';
import { getDB, DB_UPDATED_EVENT } from '../../../services/db';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import type { DietRecord, MealType, DietFeeling } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import { MEAL_LABELS, FEELING_LABELS, TAG_LABELS } from '../../../constants/diet';

const DietEntryModal = lazy(() => import('./DietEntryModal'));

const { Text } = Typography;
const dialogFallback = null;

interface DietTimelineProps {
  date: string; // YYYY-MM-DD
}

const MEAL_ICONS: Record<MealType, string> = {
  breakfast: '🍳',
  lunch: '🍱',
  dinner: '🍲',
  snack: '🍎',
};

const FEELING_ICONS: Record<DietFeeling, string> = {
  hungry: '😫',
  perfect: '😋',
  full: '😌',
  stuffed: '🤢',
  greasy: '🥴',
  light: '🥗',
};

const DietTimeline: React.FC<DietTimelineProps> = ({ date }) => {
  const [records, setRecords] = useState<DietRecord[]>([]);
  const { message, modal } = App.useApp();
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const { token } = theme.useToken();
  const ENTRY_GAP = 24;
  const CARD_HEIGHT = 200;
  const authorizedImageUrls = useAuthorizedLocalMediaUrls(records.map((record) => record.image));

  const iconStyle = useMemo(() => ({
    background: token.colorBgContainer,
    borderRadius: '50%',
    padding: 4,
    boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`,
  }), [token.colorBgContainer, token.colorBorderSecondary]);

  const fetchRecords = async () => {
    try {
      const db = await getDB();
      const dayRecords = (db.dietRecords || [])
        .filter(r => r.date === date && !r.deletedAt)
        .sort((a, b) => a.time.localeCompare(b.time));
      setRecords(dayRecords);
    } catch (error) {
      console.error('Failed to fetch diet records:', error);
    }
  };

  useEffect(() => {
    fetchRecords();
    
    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.key === 'dietRecords') {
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
          const isFirst = index === 0;
          const isLast = index === records.length - 1;

          return (
            <div
              key={record.id}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(320px, 1fr) 36px minmax(320px, 1fr)',
                columnGap: 16,
                alignItems: 'stretch',
                marginBottom: ENTRY_GAP,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                {record.image ? (
                  <Card
                    hoverable
                    size="small"
                    style={{
                      height: CARD_HEIGHT,
                      width: '100%',
                      borderRadius: 16,
                      border: `1px solid ${token.colorBorderSecondary}`,
                      background: token.colorBgContainer,
                      overflow: 'hidden',
                    }}
                    styles={{ body: { padding: 0, height: '100%' } }}
                  >
                    <Image
                      src={authorizedImageUrls[index] || undefined}
                      alt={record.name}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      styles={{ root: { width: '100%', height: '100%' } }}
                    />
                  </Card>
                ) : (
                  <div style={{ height: CARD_HEIGHT, width: '100%' }} />
                )}
              </div>

              <div style={{ position: 'relative', height: CARD_HEIGHT, overflow: 'visible' }}>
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
                  height: CARD_HEIGHT,
                  borderRadius: 16,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  background: token.colorBgContainer,
                  overflow: 'hidden',
                }}
                styles={{ body: { padding: 0, height: '100%', display: 'flex', flexDirection: 'column' } }}
              >
                <div
                  style={{
                    padding: '12px 16px 0',
                    minWidth: 0,
                    flex: 1,
                    minHeight: 0,
                    overflow: 'hidden',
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

                  <div style={{ height: 40, display: 'flex', alignItems: 'center', marginTop: 10, flexShrink: 0 }}>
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

                <div style={{ padding: '0 16px 10px', flexShrink: 0 }}>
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
                      <span style={{ fontSize: 20, lineHeight: 1 }}>{record.feeling ? FEELING_ICONS[record.feeling] : ''}</span>
                      <Text type="secondary" style={{ fontSize: 14, lineHeight: 1.2 }}>
                        {record.feeling ? (FEELING_LABELS[record.feeling] || record.feeling) : ''}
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
                        {MEAL_LABELS[record.type] || record.type}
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
                        onClick={() => setEditingRecord(record)}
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
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>
      
      {editingRecord ? (
        <Suspense fallback={dialogFallback}>
          <DietEntryModal
            visible={!!editingRecord}
            initialValues={editingRecord}
            onClose={() => setEditingRecord(null)}
            defaultDate={date}
          />
        </Suspense>
      ) : null}
    </>
  );
};

export default DietTimeline;
