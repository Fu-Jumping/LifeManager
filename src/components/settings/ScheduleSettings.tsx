import React from 'react';
import { Form, Select, Alert, Divider } from 'antd';
import dayjs from 'dayjs';
import { greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';

const { Option } = Select;

const ScheduleSettings: React.FC = () => {
    // Generate preview for date format
    const now = dayjs();
    const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
    
    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Alert 
                message="日程视图设置" 
                description="自定义日历和周视图的显示时间范围，以适应您的作息习惯。"
                type="info"
                showIcon
                style={{ marginBottom: 24 }}
            />
            
            <div style={{ display: 'flex', gap: 16 }}>
                <Form.Item name={['schedule', 'startHour']} label="每日开始时间" style={{ flex: 1 }}>
                    <Select classNames={selectClassNames}>
                        {Array.from({ length: 12 }, (_, i) => (
                            <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                        ))}
                    </Select>
                </Form.Item>
                <Form.Item name={['schedule', 'endHour']} label="每日结束时间" style={{ flex: 1 }}>
                    <Select classNames={selectClassNames}>
                        {Array.from({ length: 13 }, (_, i) => (
                            <Option key={i + 12} value={i + 12}>{(i + 12).toString().padStart(2, '0')}:00</Option>
                        ))}
                    </Select>
                </Form.Item>
            </div>
            
            <Form.Item name={['schedule', 'startOfWeek']} label="周起始日">
                <Select classNames={selectClassNames}>
                    <Option value={1}>周一 (Monday)</Option>
                    <Option value={0}>周日 (Sunday)</Option>
                </Select>
            </Form.Item>

            <Divider titlePlacement="left">每日总结逻辑</Divider>
            <Alert 
                message="每日开始时间" 
                description="设定每日总结的默认视图切换时间点：在该时间点之前打开每日总结，默认显示“昨日”；到达时间点后默认显示“今日”。如果您习惯熬夜，可将其设置为凌晨（例如 4:00）。"
                type="warning"
                showIcon
                style={{ marginBottom: 24 }}
            />
            <Form.Item name={['schedule', 'dayStartHour']} label="新的一天开始于 (针对每日总结)">
                <Select classNames={selectClassNames}>
                    {Array.from({ length: 13 }, (_, i) => (
                        <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                    ))}
                </Select>
            </Form.Item>

            <Divider titlePlacement="left">格式设置</Divider>
            <Form.Item name={['schedule', 'timeFormat']} label="时间显示格式">
                <Select classNames={selectClassNames}>
                    <Option value="24h">24小时制 (14:30)</Option>
                    <Option value="12h">12小时制 (2:30 PM)</Option>
                </Select>
            </Form.Item>
            
            <Form.Item name={['schedule', 'dateFormat']} label="日期显示格式">
                <Select classNames={selectClassNames}>
                    <Option value="YYYY-MM-DD">国际标准 ({now.format('YYYY-MM-DD')})</Option>
                    <Option value="YYYY年MM月DD日">中文格式 ({now.format('YYYY年MM月DD日')})</Option>
                    <Option value="MM/DD/YYYY">美式格式 ({now.format('MM/DD/YYYY')})</Option>
                    <Option value="DD.MM.YYYY">欧式格式 ({now.format('DD.MM.YYYY')})</Option>
                </Select>
            </Form.Item>
        </div>
    );
};

export default ScheduleSettings;
