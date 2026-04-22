import React, { useMemo } from "react";
import { Card, Col, Row, Statistic, Empty } from "antd";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  CoffeeOutlined,
  ExperimentOutlined,
  RocketOutlined,
  PayCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { DietRecord, DailyWater } from "../../../../types";
import LegendPieChart from "../../../../components/LegendPieChart";
import { TAG_LABELS, FEELING_LABELS } from "../../../../constants/diet";
import { DIET_ICON_CATEGORIES } from "../../../../data/dietIcons";
import { isActiveSyncEntity } from "../../../../utils/syncFilters";

interface DietStatisticsProps {
  dietRecords: DietRecord[];
  waterRecords: DailyWater[];
  dateRange: [dayjs.Dayjs, dayjs.Dayjs];
}

const DietStatistics: React.FC<DietStatisticsProps> = ({
  dietRecords,
  waterRecords,
  dateRange,
}) => {
  const COLORS = [
    "#10B981",
    "#6366f1",
    "#f59e0b",
    "#ec4899",
    "#3b82f6",
    "#8b5cf6",
  ];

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

  // Diet Statistics
  const dietStats = useMemo(() => {
    const [start, end] = dateRange;
    const startStr = start.format("YYYY-MM-DD");
    const endStr = end.format("YYYY-MM-DD");

    // Filter diet records
    const relevantMeals = (dietRecords || []).filter(
      (r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r),
    );

    // Filter water records
    const relevantWater = (waterRecords || []).filter(
      (r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r),
    );

    const totalWater = relevantWater.reduce((acc, cur) => acc + cur.amount, 0);
    const daysCount = end.diff(start, "day") + 1;
    const avgWater = daysCount > 0 ? Math.round(totalWater / daysCount) : 0;

    // Calculate total cost
    const totalCost = relevantMeals.reduce(
      (acc, cur) => acc + (cur.cost || 0),
      0,
    );

    // Calculate takeout rate (Base: canteen, takeout, homemade, restaurant)
    const validBaseMeals = relevantMeals.filter(
      (r) =>
        r.tags &&
        r.tags.some((tag) =>
          ["canteen", "takeout", "homemade", "restaurant"].includes(tag),
        ),
    );
    const takeoutCount = validBaseMeals.filter((r) =>
      r.tags.includes("takeout"),
    ).length;
    const takeoutRate =
      validBaseMeals.length > 0
        ? Math.round((takeoutCount / validBaseMeals.length) * 100)
        : 0;

    return {
      totalMeals: relevantMeals.length,
      totalWater,
      avgWater,
      totalCost,
      takeoutRate,
    };
  }, [dietRecords, waterRecords, dateRange]);

  const waterTrend = useMemo(() => {
    return datesInView.map((date) => {
      const record = (waterRecords || []).find((r) => r.date === date);
      const activeRecord = record && isActiveSyncEntity(record) ? record : undefined;
      return {
        date: dayjs(date).format("MM-DD"),
        amount: activeRecord?.amount || 0,
        goal: activeRecord?.goal || 2000,
      };
    });
  }, [datesInView, waterRecords]);

  const foodSourceDistribution = useMemo(() => {
    const [start, end] = dateRange;
    const startStr = start.format("YYYY-MM-DD");
    const endStr = end.format("YYYY-MM-DD");

    const relevantMeals = (dietRecords || []).filter(
      (r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r),
    );

    const dist: Record<string, number> = {};
    relevantMeals.forEach((meal) => {
      (meal.tags || []).forEach((tag) => {
        const label = TAG_LABELS[tag] || tag;
        dist[label] = (dist[label] || 0) + 1;
      });
    });

    return Object.entries(dist)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [dietRecords, dateRange]);

  const ingredientDistribution = useMemo(() => {
    const [start, end] = dateRange;
    const startStr = start.format("YYYY-MM-DD");
    const endStr = end.format("YYYY-MM-DD");

    const relevantMeals = (dietRecords || []).filter(
      (r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r),
    );

    // Create a map for fast lookup
    const iconLabelMap = new Map<string, string>();
    DIET_ICON_CATEGORIES.forEach((cat) => {
      cat.icons.forEach((icon) => {
        iconLabelMap.set(icon.id, icon.label);
      });
    });

    const dist: Record<string, number> = {};
    relevantMeals.forEach((meal) => {
      // Handle both single icon (legacy) and icons array
      const icons =
        meal.icons && meal.icons.length > 0
          ? meal.icons
          : meal.icon
            ? [meal.icon]
            : [];

      icons.forEach((iconId) => {
        const label = iconLabelMap.get(iconId) || iconId;
        dist[label] = (dist[label] || 0) + 1;
      });
    });

    return Object.entries(dist)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [dietRecords, dateRange]);

  const feelingDistribution = useMemo(() => {
    const [start, end] = dateRange;
    const startStr = start.format("YYYY-MM-DD");
    const endStr = end.format("YYYY-MM-DD");

    const relevantMeals = (dietRecords || []).filter(
      (r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r),
    );

    const dist: Record<string, number> = {};
    relevantMeals.forEach((meal) => {
      if (meal.feeling) {
        const label = FEELING_LABELS[meal.feeling] || meal.feeling;
        dist[label] = (dist[label] || 0) + 1;
      }
    });

    return Object.entries(dist)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [dietRecords, dateRange]);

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
                  区间总饮水 / 日均
                </span>
              }
              value={`${dietStats.totalWater} / ${dietStats.avgWater}`}
              suffix="ml"
              styles={{ content: { color: "#3b82f6", fontWeight: 700 } }}
              prefix={
                <CoffeeOutlined style={{ marginRight: 8, color: "#3b82f6" }} />
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  记录用餐次数
                </span>
              }
              value={dietStats.totalMeals}
              suffix="次"
              styles={{ content: { color: "#ec4899", fontWeight: 700 } }}
              prefix={
                <ExperimentOutlined
                  style={{ marginRight: 8, color: "#ec4899" }}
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
                  外卖比例
                </span>
              }
              value={dietStats.takeoutRate}
              suffix="%"
              styles={{ content: { color: "#f97316", fontWeight: 700 } }}
              prefix={
                <RocketOutlined style={{ marginRight: 8, color: "#f97316" }} />
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  饮食总支出
                </span>
              }
              value={dietStats.totalCost}
              prefix={
                <PayCircleOutlined
                  style={{ marginRight: 8, color: "#f59e0b" }}
                />
              }
              suffix="元"
              styles={{ content: { color: "#f59e0b", fontWeight: 700 } }}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[24, 24]} style={{ marginTop: 24 }}>
        <Col span={24} lg={6}>
          <Card
            title="饮水趋势"
            style={cardStyle}
            styles={{ body: { height: 350 } }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={waterTrend}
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
                  dataKey="amount"
                  name="饮水量(ml)"
                  fill="#3b82f6"
                  radius={[4, 4, 0, 0]}
                  barSize={30}
                />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        </Col>
        <Col span={24} lg={6}>
          <Card
            title="食材类型"
            style={cardStyle}
            styles={{
              body: {
                height: 350,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              },
            }}
          >
            {ingredientDistribution.length > 0 ? (
              <LegendPieChart
                data={ingredientDistribution}
                colors={COLORS}
                innerRadius={40}
                outerRadius={60}
                scrollable={true}
                legendCols={2}
                height={350}
              />
            ) : (
              <Empty description="暂无数据" />
            )}
          </Card>
        </Col>
        <Col span={24} lg={6}>
          <Card
            title="饮食来源"
            style={cardStyle}
            styles={{
              body: {
                height: 350,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              },
            }}
          >
            {foodSourceDistribution.length > 0 ? (
              <LegendPieChart
                data={foodSourceDistribution}
                colors={COLORS}
                innerRadius={40}
                outerRadius={60}
                scrollable={true}
                legendCols={2}
                height={350}
              />
            ) : (
              <Empty description="暂无数据" />
            )}
          </Card>
        </Col>
        <Col span={24} lg={6}>
          <Card
            title="用餐感受"
            style={cardStyle}
            styles={{
              body: {
                height: 350,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              },
            }}
          >
            {feelingDistribution.length > 0 ? (
              <LegendPieChart
                data={feelingDistribution}
                colors={COLORS}
                innerRadius={40}
                outerRadius={60}
                scrollable={true}
                legendCols={2}
                height={350}
              />
            ) : (
              <Empty description="暂无数据" />
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
};

export default DietStatistics;
