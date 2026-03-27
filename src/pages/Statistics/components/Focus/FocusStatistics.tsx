import React, { useMemo } from "react";
import { Card, Col, Row, Statistic, Empty, Typography } from "antd";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  AreaChart,
  Area,
  ResponsiveContainer,
} from "recharts";
import {
  ClockCircleOutlined,
  CheckCircleOutlined,
  FireOutlined,
  RiseOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { Task, FocusLog, Habit, HabitRecord } from "../../../../types";
import { isProjectTask } from "../../../../services/projectRules";
import LegendPieChart from "../../../../components/LegendPieChart";
import {
  findActiveHabitRecord,
  isActiveFocusLog,
  isActiveHabit,
} from "../../../../utils/syncFilters";

interface FocusStatisticsProps {
  tasks: Task[];
  focusLogs: FocusLog[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  dateRange: [dayjs.Dayjs, dayjs.Dayjs];
  rangeType: "today" | "week" | "month" | "custom";
}

const FocusStatistics: React.FC<FocusStatisticsProps> = ({
  tasks,
  focusLogs,
  habits,
  habitRecords,
  dateRange,
  rangeType,
}) => {
  const COLORS = [
    "#10B981",
    "#6366f1",
    "#f59e0b",
    "#ec4899",
    "#3b82f6",
    "#8b5cf6",
  ];
  const activeFocusLogs = useMemo(
    () => focusLogs.filter(isActiveFocusLog),
    [focusLogs],
  );
  const activeHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);
  const activeHabitRecords = useMemo(
    () => habitRecords.filter((record) => !record.deletedAt),
    [habitRecords],
  );

  const datesInView = useMemo(() => {
    const [start, end] = dateRange;
    const days = [];
    let curr = start.clone();
    let count = 0;
    while ((curr.isBefore(end) || curr.isSame(end, "day")) && count < 366) {
      days.push(curr.format("YYYY-MM-DD"));
      curr = curr.add(1, "day");
      count++;
    }
    return days;
  }, [dateRange]);

  const totalFocusTimeInRange = useMemo(() => {
    const [start, end] = dateRange;
    return activeFocusLogs
      .filter((l) => {
        const d = dayjs(l.date);
        return (
          (d.isSame(start, "day") || d.isAfter(start)) &&
          (d.isSame(end, "day") || d.isBefore(end))
        );
      })
      .reduce((acc, cur) => acc + cur.duration, 0);
  }, [activeFocusLogs, dateRange]);

  const taskStats = useMemo(() => {
    const [start, end] = dateRange;

    const relevantTasks = tasks.filter((t) => {
      if (isProjectTask(t)) return false;
      const targetDate = t.startDate || t.planDate || t.updatedAt.split("T")[0];
      const d = dayjs(targetDate);
      return (
        (d.isSame(start, "day") || d.isAfter(start)) &&
        (d.isSame(end, "day") || d.isBefore(end))
      );
    });

    const completed = relevantTasks.filter(
      (t) => t.status === "completed",
    ).length;
    const validTotal = relevantTasks.length;

    return { completed, total: validTotal };
  }, [tasks, dateRange]);

  const habitData = useMemo(() => {
    return datesInView.map((date) => {
      let totalPercent = 0;
      let habitCount = 0;

      activeHabits.forEach((h) => {
        const record = findActiveHabitRecord(activeHabitRecords, h.id, date);
        const val = record?.value || 0;
        const p = Math.min(100, (val / h.goal) * 100);
        totalPercent += p;
        habitCount++;
      });

      return {
        date: dayjs(date).format("MM-DD"),
        rate: habitCount > 0 ? Math.round(totalPercent / habitCount) : 0,
      };
    });
  }, [datesInView, activeHabits, activeHabitRecords]);

  const focusData = useMemo(() => {
    return datesInView.map((date) => {
      const logs = activeFocusLogs.filter((l) => l.date === date);
      const totalMinutes = logs.reduce((acc, cur) => acc + cur.duration, 0);
      return {
        date: dayjs(date).format("MM-DD"),
        minutes: totalMinutes,
      };
    });
  }, [datesInView, activeFocusLogs]);

  // Today specific: Focus distribution by tag
  const todayFocusDistribution = useMemo(() => {
    if (rangeType !== "today") return [];
    const todayStr = dateRange[0].format("YYYY-MM-DD");
    const logs = activeFocusLogs.filter((l) => l.date === todayStr);

    const dist: { [key: string]: number } = {};
    logs.forEach((l) => {
      const key = l.tag || "无标签";
      dist[key] = (dist[key] || 0) + l.duration;
    });

    return Object.entries(dist).map(([name, value]) => ({ name, value }));
  }, [activeFocusLogs, rangeType, dateRange]);

  // Today specific: Task Status
  const todayTaskDistribution = useMemo(() => {
    if (rangeType !== "today") return [];
    const todayStr = dateRange[0].format("YYYY-MM-DD");
    const relevantTasks = tasks.filter((t) => {
      if (isProjectTask(t)) return false;
      const d = t.startDate || t.planDate;
      return d === todayStr;
    });

    const dist = { completed: 0, todo: 0 };
    relevantTasks.forEach((t) => {
      if (t.status === "completed") dist.completed++;
      else dist.todo++;
    });

    return [
      { name: "已完成", value: dist.completed, color: "#10b981" },
      { name: "待办", value: dist.todo, color: "#e5e7eb" },
    ].filter((d) => d.value > 0);
  }, [tasks, rangeType, dateRange]);

  const cardStyle = {
    borderRadius: 16,
    boxShadow: "0 4px 15px var(--color-shadow)",
    border: "none",
    height: "100%",
    background: "var(--color-bg-container)",
  };

  return (
    <div>
      <Row gutter={[24, 24]}>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  区间专注时长
                </span>
              }
              value={totalFocusTimeInRange}
              suffix="分钟"
              styles={{
                content: { color: "var(--color-primary)", fontWeight: 700 },
              }}
              prefix={
                <ClockCircleOutlined
                  style={{ marginRight: 8, color: "var(--color-primary)" }}
                />
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  已完成任务
                </span>
              }
              value={taskStats.completed}
              suffix={`/ ${taskStats.total}`}
              styles={{
                content: { color: "var(--color-primary)", fontWeight: 700 },
              }}
              prefix={
                <CheckCircleOutlined
                  style={{ marginRight: 8, color: "var(--color-primary)" }}
                />
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  平均习惯打卡率
                </span>
              }
              value={
                habitData.length > 0
                  ? Math.round(
                      habitData.reduce((acc, cur) => acc + cur.rate, 0) /
                        habitData.length,
                    )
                  : 0
              }
              suffix="%"
              styles={{ content: { color: "#f59e0b", fontWeight: 700 } }}
              prefix={
                <FireOutlined style={{ marginRight: 8, color: "#f59e0b" }} />
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  日均专注
                </span>
              }
              value={
                datesInView.length > 0
                  ? Math.round(totalFocusTimeInRange / datesInView.length)
                  : 0
              }
              suffix="分钟"
              styles={{
                content: { color: "var(--color-primary)", fontWeight: 700 },
              }}
              prefix={
                <RiseOutlined
                  style={{ marginRight: 8, color: "var(--color-primary)" }}
                />
              }
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[24, 24]} style={{ marginTop: 24 }}>
        {rangeType === "today" ? (
          <>
            <Col span={24} lg={12}>
              <Card
                title="专注内容分布"
                style={cardStyle}
                styles={{
                  body: {
                    height: 300,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  },
                }}
              >
                {todayFocusDistribution.length > 0 ? (
                  <LegendPieChart
                    data={todayFocusDistribution}
                    colors={COLORS}
                    height={260}
                    innerRadius={40}
                    outerRadius={60}
                    scrollable={true}
                    legendCols={2}
                    minChartHeight={160}
                  />
                ) : (
                  <Empty description="今日暂无专注记录" />
                )}
              </Card>
            </Col>
            <Col span={24} lg={12}>
              <Card
                title="任务完成情况"
                style={cardStyle}
                styles={{
                  body: {
                    height: 300,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  },
                }}
              >
                {todayTaskDistribution.length > 0 ? (
                  <LegendPieChart
                    data={todayTaskDistribution}
                    colors={COLORS}
                    height={260}
                    innerRadius={40}
                    outerRadius={60}
                    scrollable={true}
                    legendCols={2}
                    minChartHeight={160}
                  />
                ) : (
                  <Empty description="今日无任务" />
                )}
              </Card>
            </Col>
          </>
        ) : (
          <>
            <Col span={24} lg={12}>
              <Card
                title="专注时长趋势"
                style={cardStyle}
                styles={{ body: { height: 300 } }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={focusData}
                    margin={{ top: 20, right: 30, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--color-border-light)"
                    />
                    <XAxis
                      dataKey="date"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "var(--color-text-secondary)" }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "var(--color-text-secondary)" }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: "none",
                        boxShadow: "0 4px 12px var(--color-shadow)",
                        background: "var(--color-bg-elevated)",
                        color: "var(--color-text-main)",
                      }}
                      cursor={{ fill: "var(--color-bg-item-hover)" }}
                    />
                    <Legend iconType="circle" />
                    <Bar
                      dataKey="minutes"
                      name="专注时长(分)"
                      fill="var(--color-primary)"
                      radius={[4, 4, 0, 0]}
                      barSize={30}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </Card>
            </Col>

            <Col span={24} lg={12}>
              <Card
                title="习惯打卡完成率趋势"
                style={cardStyle}
                styles={{ body: { height: 300 } }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={habitData}
                    margin={{ top: 20, right: 30, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient
                        id="colorRate"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="5%"
                          stopColor="var(--color-primary)"
                          stopOpacity={0.2}
                        />
                        <stop
                          offset="95%"
                          stopColor="var(--color-primary)"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--color-border-light)"
                    />
                    <XAxis
                      dataKey="date"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "var(--color-text-secondary)" }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "var(--color-text-secondary)" }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: "none",
                        boxShadow: "0 4px 12px var(--color-shadow)",
                        background: "var(--color-bg-elevated)",
                        color: "var(--color-text-main)",
                      }}
                    />
                    <Legend iconType="circle" />
                    <Area
                      type="monotone"
                      dataKey="rate"
                      name="完成率(%)"
                      stroke="var(--color-primary)"
                      fillOpacity={1}
                      fill="url(#colorRate)"
                      strokeWidth={3}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </Card>
            </Col>
          </>
        )}
      </Row>
    </div>
  );
};

export default FocusStatistics;
