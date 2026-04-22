import React, { useMemo } from "react";
import {
  Card,
  Col,
  Row,
  Statistic,
  Empty,
  Typography,
  Tooltip as AntTooltip,
} from "antd";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  ZAxis,
  ReferenceLine,
  Cell,
} from "recharts";
import dayjs from "dayjs";
import type { SleepRecord } from "../../../../types";
import { SLEEP_FACTORS, QUALITY_OPTIONS } from "./constants";
import { MoonOutlined, StarOutlined } from "@ant-design/icons";
import { isActiveSyncEntity } from "../../../../utils/syncFilters";

const { Title, Text } = Typography;

interface SleepStatisticsProps {
  records: SleepRecord[];
  dateRange: [dayjs.Dayjs, dayjs.Dayjs];
}

const SleepStatistics: React.FC<SleepStatisticsProps> = ({
  records,
  dateRange,
}) => {
  const filteredRecords = useMemo(() => {
    const [start, end] = dateRange;
    const startStr = start.format("YYYY-MM-DD");
    const endStr = end.format("YYYY-MM-DD");
    return records
      .filter((r) => r.date >= startStr && r.date <= endStr && isActiveSyncEntity(r))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [records, dateRange]);

  const stats = useMemo(() => {
    if (filteredRecords.length === 0)
      return { avgDuration: 0, avgQuality: 0, totalDays: 0 };
    const totalDuration = filteredRecords.reduce(
      (acc, cur) => acc + cur.duration,
      0,
    );
    const totalQuality = filteredRecords.reduce(
      (acc, cur) => acc + cur.quality,
      0,
    );
    return {
      avgDuration: Math.round(totalDuration / filteredRecords.length),
      avgQuality: totalQuality / filteredRecords.length,
      totalDays: filteredRecords.length,
    };
  }, [filteredRecords]);

  // 1. Trends Data
  const trendsData = useMemo(() => {
    return filteredRecords.map((r) => ({
      date: dayjs(r.date).format("MM-DD"),
      duration: Number((r.duration / 60).toFixed(1)), // Hours
      quality: r.quality,
      factors: r.tags || [],
    }));
  }, [filteredRecords]);

  // 2. Impact Data
  const impactData = useMemo(() => {
    if (filteredRecords.length < 5) return []; // Need enough data
    const overallAvgQuality = stats.avgQuality;

    const factorStats: Record<string, { totalQuality: number; count: number }> =
      {};

    filteredRecords.forEach((r) => {
      (r.tags || []).forEach((tag) => {
        if (!factorStats[tag]) factorStats[tag] = { totalQuality: 0, count: 0 };
        factorStats[tag].totalQuality += r.quality;
        factorStats[tag].count += 1;
      });
    });

    return SLEEP_FACTORS.map((factor) => {
      const stat = factorStats[factor.id];
      if (!stat || stat.count < 2) return null; // Ignore rare factors
      const avg = stat.totalQuality / stat.count;
      const diff = avg - overallAvgQuality;
      return {
        name: factor.label,
        diff: Number(diff.toFixed(2)),
        type: factor.type,
        count: stat.count,
      };
    })
      .filter(Boolean)
      .sort((a, b) => (a?.diff || 0) - (b?.diff || 0));
  }, [filteredRecords, stats.avgQuality]);

  // 3. Scatter Data (Bedtime vs Quality)
  const scatterData = useMemo(() => {
    return filteredRecords.map((r) => {
      const [h, m] = r.bedTime.split(":").map(Number);
      // Normalize time: 22:00 -> 22, 01:00 -> 25
      let timeVal = h + m / 60;
      if (h < 12) timeVal += 24;

      return {
        x: Number(timeVal.toFixed(2)),
        y: r.quality,
        date: r.date,
      };
    });
  }, [filteredRecords]);

  if (filteredRecords.length === 0) {
    return <Empty description="暂无睡眠记录" />;
  }

  const formatDurationText = (min: number) => {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  };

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
        {/* Core Stats */}
        <Col span={8}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  平均睡眠时长
                </span>
              }
              value={formatDurationText(stats.avgDuration)}
              prefix={
                <MoonOutlined style={{ marginRight: 8, color: "#3B82F6" }} />
              }
              styles={{ content: { color: "#3B82F6", fontWeight: 700 } }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  平均睡眠质量
                </span>
              }
              value={stats.avgQuality.toFixed(1)}
              suffix="/ 5.0"
              prefix={
                <StarOutlined style={{ marginRight: 8, color: "#F59E0B" }} />
              }
              styles={{ content: { color: "#F59E0B", fontWeight: 700 } }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card style={cardStyle} styles={{ body: { padding: 24 } }}>
            <Statistic
              title={
                <span style={{ color: "var(--color-text-secondary)" }}>
                  记录天数
                </span>
              }
              value={stats.totalDays}
              suffix="天"
              styles={{
                content: { color: "var(--color-text-main)", fontWeight: 700 },
              }}
            />
          </Card>
        </Col>

        {/* Trends Chart */}
        <Col span={24} lg={16}>
          <Card title="睡眠趋势与质量" style={cardStyle}>
            <div style={{ height: 350 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={trendsData}
                  margin={{ top: 20, right: 20, bottom: 20, left: 20 }}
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
                    yAxisId="left"
                    orientation="left"
                    stroke="#3B82F6"
                    axisLine={false}
                    tickLine={false}
                    unit="h"
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#F59E0B"
                    domain={[0, 5]}
                    axisLine={false}
                    tickLine={false}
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
                  <Legend />
                  <ReferenceLine
                    y={6}
                    yAxisId="left"
                    stroke="#10B981"
                    strokeDasharray="3 3"
                    label={{
                      position: "right",
                      value: "6h",
                      fill: "#10B981",
                      fontSize: 12,
                    }}
                  />
                  <ReferenceLine
                    y={7.5}
                    yAxisId="left"
                    stroke="#F59E0B"
                    strokeDasharray="3 3"
                    label={{
                      position: "right",
                      value: "7.5h",
                      fill: "#F59E0B",
                      fontSize: 12,
                    }}
                  />
                  <ReferenceLine
                    y={9}
                    yAxisId="left"
                    stroke="#EF4444"
                    strokeDasharray="3 3"
                    label={{
                      position: "right",
                      value: "9h",
                      fill: "#EF4444",
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="duration"
                    name="时长(h)"
                    fill="#3B82F6"
                    barSize={20}
                    radius={[4, 4, 0, 0]}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="quality"
                    name="质量"
                    stroke="#F59E0B"
                    strokeWidth={3}
                    dot={{ r: 4 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </Col>

        {/* Impact Chart */}
        <Col span={24} lg={8}>
          <Card
            title="影响因子分析 (偏差值)"
            style={cardStyle}
            extra={
              <AntTooltip title="正值表示该因素出现时睡眠质量高于平均水平，负值表示低于平均水平">
                <span style={{ cursor: "pointer" }}>?</span>
              </AntTooltip>
            }
          >
            <div style={{ height: 350 }}>
              {impactData && impactData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    layout="vertical"
                    data={impactData}
                    margin={{ top: 20, right: 20, bottom: 20, left: 20 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      horizontal={false}
                      stroke="var(--color-border-light)"
                    />
                    <XAxis
                      type="number"
                      domain={["dataMin - 0.5", "dataMax + 0.5"]}
                      hide
                    />
                    <YAxis
                      dataKey="name"
                      type="category"
                      width={80}
                      tick={{ fill: "var(--color-text-main)" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "transparent" }}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const data = payload[0].payload;
                          return (
                            <div
                              style={{
                                background: "var(--color-bg-elevated)",
                                padding: "8px 12px",
                                borderRadius: 8,
                                boxShadow: "0 4px 12px var(--color-shadow)",
                              }}
                            >
                              <div
                                style={{
                                  fontWeight: "bold",
                                  color: "var(--color-text-main)",
                                }}
                              >
                                {data.name}
                              </div>
                              <div
                                style={{
                                  color: data.diff > 0 ? "#10B981" : "#EF4444",
                                }}
                              >
                                质量偏差: {data.diff > 0 ? "+" : ""}
                                {data.diff}
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--color-text-secondary)",
                                }}
                              >
                                样本数: {data.count}
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <ReferenceLine x={0} stroke="var(--color-text-secondary)" />
                    <Bar dataKey="diff" barSize={20} radius={[0, 4, 4, 0]}>
                      {impactData.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={entry && entry.diff > 0 ? "#10B981" : "#EF4444"}
                        />
                      ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexDirection: "column",
                  }}
                >
                  <Empty description="数据不足以分析" />
                  <Text type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
                    需至少5天且包含标签记录
                  </Text>
                </div>
              )}
            </div>
          </Card>
        </Col>

        {/* Scatter Chart */}
        <Col span={24}>
          <Card title="入睡时间 vs 睡眠质量" style={cardStyle}>
            <div style={{ height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart
                  margin={{ top: 20, right: 20, bottom: 20, left: 20 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--color-border-light)"
                  />
                  <XAxis
                    type="number"
                    dataKey="x"
                    name="入睡时间"
                    domain={[18, 30]} // 18:00 to 06:00 (next day)
                    tickFormatter={(val) => {
                      const h = Math.floor(val >= 24 ? val - 24 : val);
                      return `${h.toString().padStart(2, "0")}:00`;
                    }}
                    tick={{ fill: "var(--color-text-secondary)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="number"
                    dataKey="y"
                    name="质量"
                    domain={[0, 6]}
                    tickCount={6}
                    tick={{ fill: "var(--color-text-secondary)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ strokeDasharray: "3 3" }}
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        const data = payload[0].payload;
                        const h = Math.floor(
                          data.x >= 24 ? data.x - 24 : data.x,
                        );
                        const m = Math.round((data.x % 1) * 60);
                        const timeStr = `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
                        return (
                          <div
                            style={{
                              background: "var(--color-bg-elevated)",
                              padding: "8px 12px",
                              borderRadius: 8,
                              boxShadow: "0 4px 12px var(--color-shadow)",
                            }}
                          >
                            <div style={{ color: "var(--color-text-main)" }}>
                              日期: {data.date}
                            </div>
                            <div style={{ color: "var(--color-text-main)" }}>
                              入睡: {timeStr}
                            </div>
                            <div style={{ color: "var(--color-primary)" }}>
                              质量: {data.y}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Scatter name="记录" data={scatterData} fill="#8884d8">
                    {scatterData.map((entry, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={
                          QUALITY_OPTIONS.find((q) => q.value === entry.y)
                            ?.color || "#8884d8"
                        }
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
};

export default SleepStatistics;
