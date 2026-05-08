import React from 'react';
import { Button, Divider, Form, Input, Space, Typography, Upload } from 'antd';
import { DeleteOutlined, DownloadOutlined, FolderOpenOutlined, UploadOutlined } from '@ant-design/icons';
import type { FormInstance, UploadProps } from 'antd';

const { Title } = Typography;

const tabContentStyle: React.CSSProperties = {
  padding: '0 20px 8px',
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
};

const settingsCardStyle: React.CSSProperties = {
  padding: 16,
  borderRadius: 12,
};

const settingsCardRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  flexWrap: 'wrap',
};

const settingsCardCopyStyle: React.CSSProperties = {
  flex: '1 1 240px',
  minWidth: 0,
};

interface UserOptionsDataTabProps {
  form: FormInstance;
  onSelectExportPath: () => void | Promise<void>;
  onExport: () => void | Promise<void>;
  onImport: UploadProps['beforeUpload'];
  onClearData: () => void;
}

const UserOptionsDataTab: React.FC<UserOptionsDataTabProps> = ({
  form,
  onSelectExportPath,
  onExport,
  onImport,
  onClearData,
}) => {
  return (
    <div style={tabContentStyle}>
      <Form form={form} layout="vertical">
        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>
          数据设置
        </Title>
        <Form.Item label="默认导出目录">
          <Space.Compact style={{ width: '100%' }}>
            <Form.Item name="exportPath" noStyle>
              <Input
                readOnly
                placeholder="未设置（导出时再选择）"
              />
            </Form.Item>
            <Button icon={<FolderOpenOutlined />} onClick={() => void onSelectExportPath()}>
              选择
            </Button>
            <Button danger onClick={() => form.setFieldValue('exportPath', '')}>
              清除
            </Button>
          </Space.Compact>
        </Form.Item>
      </Form>

      <Space orientation="vertical" style={{ width: '100%' }} size="large">
        <div
          style={{
            background: 'var(--color-bg-subtle)',
            ...settingsCardStyle,
            border: '1px solid var(--color-border-light)',
          }}
        >
          <div style={settingsCardRowStyle}>
            <div style={settingsCardCopyStyle}>
              <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>导出备份</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                把当前全部数据保存成 JSON 备份文件。
              </div>
            </div>
            <Button icon={<DownloadOutlined />} onClick={() => void onExport()}>
              立即导出
            </Button>
          </div>
        </div>

        <div
          style={{
            background: 'var(--color-bg-subtle)',
            ...settingsCardStyle,
            border: '1px solid var(--color-border-light)',
          }}
        >
          <div style={settingsCardRowStyle}>
            <div style={settingsCardCopyStyle}>
              <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>导入备份</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                从备份文件恢复数据，会覆盖当前内容。
              </div>
            </div>
            <Upload beforeUpload={onImport} showUploadList={false} accept=".json">
              <Button icon={<UploadOutlined />}>选择文件</Button>
            </Upload>
          </div>
        </div>

        <Divider style={{ margin: 0 }} />

        <div
          style={{
            background: 'var(--color-bg-danger-subtle)',
            ...settingsCardStyle,
            border: '1px solid var(--color-border-danger)',
          }}
        >
          <div style={settingsCardRowStyle}>
            <div style={settingsCardCopyStyle}>
              <div style={{ fontWeight: 600, color: 'color-mix(in srgb, #EF4444 72%, var(--color-text-main))' }}>危险区域</div>
              <div style={{ fontSize: 12, color: 'color-mix(in srgb, #EF4444 56%, var(--color-text-secondary))' }}>清除所有本地数据，但保留设置项。</div>
            </div>
            <Button danger icon={<DeleteOutlined />} onClick={onClearData}>
              清除所有数据
            </Button>
          </div>
        </div>
      </Space>
    </div>
  );
};

export default UserOptionsDataTab;
