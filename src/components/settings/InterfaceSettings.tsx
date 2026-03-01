import React from 'react';
import { Form, Switch, Divider } from 'antd';

const InterfaceSettings: React.FC = () => {
    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Divider titlePlacement="left">启动设置</Divider>
            <Form.Item name={['interface', 'showSplashScreen']} label="显示开屏动画" valuePropName="checked">
                <Switch />
            </Form.Item>
        </div>
    );
};

export default InterfaceSettings;
