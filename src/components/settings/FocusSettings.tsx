import React from 'react';
import { Form, InputNumber, Switch, Slider, Select, Divider } from 'antd';
import { greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';

const { Option } = Select;

const FocusSettings: React.FC = () => {
    const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Divider titlePlacement="left">番茄钟设置</Divider>
            <Form.Item name={['focus', 'defaultDuration']} label="默认专注时长 (分钟)">
                <InputNumber min={1} max={180} />
            </Form.Item>
            
            <Form.Item name={['focus', 'allowManualEntry']} label="允许手动补录记录" valuePropName="checked">
                <Switch />
            </Form.Item>

            <Divider titlePlacement="left">声音设置</Divider>
            <Form.Item name={['focus', 'sounds', 'volume']} label="提示音量">
                <Slider 
                    min={0} 
                    max={100} 
                    marks={{ 0: '静音', 50: '50%', 100: '最大' }}
                />
            </Form.Item>
            
            <Form.Item label="提示音效 (Coming Soon)" tooltip="更多音效将在后续版本中支持">
                <Select disabled defaultValue="default" classNames={selectClassNames}>
                    <Option value="default">默认提示音</Option>
                </Select>
            </Form.Item>
        </div>
    );
};

export default FocusSettings;
