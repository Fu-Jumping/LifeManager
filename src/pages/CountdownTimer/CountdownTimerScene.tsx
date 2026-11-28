import React from 'react';
import { Button, Tag } from 'antd';
import { CalendarOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { AppSettings, Countdown } from '../../types';
import { formatDate, formatTime } from '../../utils/dateFormatting';
import { getCountdownMetrics } from '../../services/countdownMetrics';
import { COUNTDOWN_CATEGORIES } from '../../components/countdown/CountdownFormModal';
import { PaperTabs } from '../../components/paper';
import PaperEmptyState from '../ProjectCompanion/components/PaperEmptyState';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import './CountdownTimerScene.css';

interface CountdownTimerSceneProps {
  countdowns: Countdown[];
  filteredCountdowns: Countdown[];
  settings: AppSettings | null;
  selectedCategory: string;
  onCategoryChange: (category: string) => void;
  onAdd: () => void;
  onEdit: (countdown: Countdown) => void;
  onDelete: (id: string) => void;
}

const CountdownTimerScene: React.FC<CountdownTimerSceneProps> = ({
  countdowns,
  filteredCountdowns,
  settings,
  selectedCategory,
  onCategoryChange,
  onAdd,
  onEdit,
  onDelete,
}) => {
  const recordsScrollbar = useTransientScrollbar();
  const primary = filteredCountdowns[0];
  const primaryMetrics = primary ? getCountdownMetrics(primary.targetDate) : null;
  const categoryFor = (category: string) => COUNTDOWN_CATEGORIES.find((item) => item.value === category) || { label: category, value: 'Other', color: '#8d968b' };
  const categoryOptions = [
    { value: 'All', label: '全部' },
    ...COUNTDOWN_CATEGORIES.map((category) => ({ value: category.value, label: category.label })),
  ];
  const primaryCategory = primary ? categoryFor(primary.category) : null;
  const targetLabel = (item: Countdown) => {
    const target = dayjs(item.targetDate);
    const date = formatDate(target, settings || undefined);
    return getCountdownMetrics(item.targetDate).isAllDay ? date : `${date} ${formatTime(target.format('HH:mm'), settings || undefined)}`;
  };

  return (
    <div className="countdown-timer-scene" data-testid="countdown-timer-figma-scene" data-material="paper">
      <div className="countdown-timer-scene__toolbar">
        <PaperTabs
          items={categoryOptions}
          activeKey={selectedCategory}
          onChange={onCategoryChange}
          ariaLabel="倒计时分类"
          className="countdown-timer-scene__filters"
          testId="countdown-timer-category-tabs"
        />
        {countdowns.length ? <Button className="countdown-timer-scene__new-button" type="primary" icon={<PlusOutlined />} onClick={onAdd} size="large" shape="round">新建倒计时</Button> : null}
      </div>

      <div className="countdown-timer-scene__layout">
        <div className="countdown-timer-scene__left-column">
          {primary ? (
            <section className="countdown-timer-scene__feature-card" data-testid="countdown-feature-card" data-material="paper">
              <Tag className="countdown-timer-scene__feature-badge">最近的重要日子</Tag>
              <div className="countdown-timer-scene__feature-main">
                <div className="countdown-timer-scene__feature-icon"><CalendarOutlined aria-hidden="true" /></div>
                <div className="countdown-timer-scene__feature-copy">
                  <h2>{primary.title}</h2>
                  <div className="countdown-timer-scene__feature-tags">
                    <Tag color={primary.color || primaryCategory?.color}>{primaryCategory?.label || primary.category}</Tag>
                  </div>
                </div>
              </div>
              <div className="countdown-timer-scene__calendar-plaque" data-testid="countdown-feature-calendar-plaque">
                <span>目标日期</span>
                <strong>{dayjs(primary.targetDate).format('YYYY-MM-DD')}</strong>
                <b>{dayjs(primary.targetDate).format('ddd')}</b>
              </div>
              <div className="countdown-timer-scene__feature-count"><span>还剩</span><strong>{primaryMetrics?.days || 0}</strong><em>天</em><strong>{String(primaryMetrics?.hours || 0).padStart(2, '0')}</strong><em>小时</em></div>
              <p className="countdown-timer-scene__motto"><span>每一步靠近，都在创造未来的自己</span></p>
            </section>
          ) : (
            <section className="countdown-timer-scene__empty-card" data-testid="countdown-feature-empty" data-material="paper">
              <PaperEmptyState
                icon="navHourglass"
                density="compact"
                className="countdown-timer-scene__empty-state"
                title="还没有重要日子"
                description="创建一个倒计时，把值得期待的节点放到这里。"
                action={<Button className="countdown-timer-scene__new-button" type="primary" icon={<PlusOutlined />} onClick={onAdd} size="large" shape="round">新建倒计时</Button>}
              />
            </section>
          )}
        </div>

        <section className="countdown-timer-scene__records-panel">
          <div
            className={`countdown-timer-scene__records-inner ${recordsScrollbar.scrollbarClassName}`}
            data-testid="countdown-timer-scene-records"
            onScroll={recordsScrollbar.handleScroll}
          >
            {filteredCountdowns.length ? filteredCountdowns.slice(0, 4).map((item) => {
              const metrics = getCountdownMetrics(item.targetDate);
              const category = categoryFor(item.category);
              return (
                <article className="countdown-timer-scene__record-card" key={item.id} data-testid={`countdown-record-${item.id}`}>
                  <div className="countdown-timer-scene__record-icon" data-testid={`countdown-record-icon-${item.id}`} style={{ color: item.color || category.color }}>
                    <CalendarOutlined aria-hidden="true" />
                  </div>
                  <div className="countdown-timer-scene__record-copy">
                    <div><h3>{item.title}</h3><Tag color={item.color || category.color}>{category.label}</Tag></div>
                    <p>目标日期&nbsp;&nbsp;{targetLabel(item)}</p>
                  </div>
                  <div className={`countdown-timer-scene__record-value${metrics.isPast ? ' is-past' : ''}`}>
                    <span>{metrics.isPast ? '已过' : '还剩'}</span>
                    <strong>{metrics.isPast ? metrics.days : metrics.days || '今天'}</strong>
                    {metrics.isPast || metrics.days ? <em>天</em> : null}
                  </div>
                  <div className="countdown-timer-scene__record-actions">
                    <Button type="text" aria-label={`编辑${item.title}`} icon={<EditOutlined />} onClick={() => onEdit(item)} />
                    <Button type="text" danger aria-label={`删除${item.title}`} icon={<DeleteOutlined />} onClick={() => onDelete(item.id)} />
                  </div>
                </article>
              );
            }) : (
              <PaperEmptyState
                icon="navHourglass"
                density="inline"
                className="countdown-timer-scene__records-empty"
                title="当前分类还没有倒计时"
                description="新增一个重要日子后，会按时间顺序出现在这里。"
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export default CountdownTimerScene;
