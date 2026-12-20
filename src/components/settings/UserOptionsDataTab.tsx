import React from 'react';
import { Form, Typography, Upload } from 'antd';
import type { FormInstance, UploadProps } from 'antd';
import { DSButton, DSInput } from '../design-system';

const { Title } = Typography;

const tabContentStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
};

const settingsCardStyle: React.CSSProperties = {
  padding: 0,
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
  backupBusy?: boolean;
  onSelectExportPath: () => void | Promise<void>;
  onExport: () => void | Promise<void>;
  onExportJson?: () => void | Promise<void>;
  onPickAndImport?: () => void | Promise<void>;
  useNativeImport?: boolean;
  onImport: UploadProps['beforeUpload'];
  onClearData: () => void;
}

const UserOptionsDataTab: React.FC<UserOptionsDataTabProps> = ({
  form,
  backupBusy = false,
  onSelectExportPath,
  onExport,
  onExportJson,
  onPickAndImport,
  useNativeImport = false,
  onImport,
  onClearData,
}) => {
  return (
    <div style={tabContentStyle}>
      <Title level={4} style={{ color: 'var(--lm-ds-label-primary, var(--lm-paper-text))', marginTop: 0, marginBottom: 16 }}>
        数据设置
      </Title>
      <div className="user-options-paper__card-stack">
        <section className="user-options-paper__section-card">
          <Title level={5} style={{ marginTop: 0 }}>导出目录</Title>
          <Form.Item label="默认导出目录" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
              <Form.Item name="exportPath" noStyle>
                <DSInput
                  readOnly
                  wrapperClassName="flex-1"
                  style={{ width: '100%' }}
                  placeholder="未设置（导出时再选择）"
                />
              </Form.Item>
              <DSButton
                intent="solid"
                mode="outlined"
                icon="folder-open"
                disabled={backupBusy}
                onClick={() => void onSelectExportPath()}
              >
                选择
              </DSButton>
              <DSButton
                intent="danger"
                mode="outlined"
                disabled={backupBusy}
                onClick={() => form.setFields([{ name: 'exportPath', value: '', touched: true }])}
              >
                清除
              </DSButton>
            </div>
          </Form.Item>
        </section>

        <section className="user-options-paper__section-card">
          <Title level={5} style={{ marginTop: 0 }}>备份</Title>
          <div style={settingsCardStyle}>
            <div style={settingsCardRowStyle}>
              <div style={settingsCardCopyStyle}>
                <div style={{ fontWeight: 600, color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>导出完整备份</div>
                <div style={{ fontSize: 12, color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))' }}>
                  打包全部本地数据、本地笔记及常用偏好（.zip），不含 AI 接口密钥。
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  icon="download"
                  loading={backupBusy}
                  disabled={backupBusy}
                  onClick={() => void onExport()}
                >
                  导出完整备份
                </DSButton>
                {onExportJson && (
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    icon="file-text"
                    loading={backupBusy}
                    disabled={backupBusy}
                    onClick={() => void onExportJson()}
                  >
                    导出 JSON
                  </DSButton>
                )}
              </div>
            </div>
          </div>

          <div style={{ ...settingsCardStyle, marginTop: 16 }}>
            <div style={settingsCardRowStyle}>
              <div style={settingsCardCopyStyle}>
                <div style={{ fontWeight: 600, color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>导入备份</div>
                <div style={{ fontSize: 12, color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))' }}>
                  支持完整备份包（.zip）或 JSON 备份恢复；导入前会自动保留一份本机应急备份。
                </div>
              </div>
              {useNativeImport && onPickAndImport ? (
                <DSButton
                  intent="solid"
                  mode="outlined"
                  icon="upload"
                  loading={backupBusy}
                  disabled={backupBusy}
                  onClick={() => void onPickAndImport()}
                >
                  选择备份文件
                </DSButton>
              ) : (
                <Upload beforeUpload={onImport} showUploadList={false} accept=".json" disabled={backupBusy}>
                  <DSButton intent="solid" mode="outlined" icon="upload" disabled={backupBusy}>
                    选择文件
                  </DSButton>
                </Upload>
              )}
            </div>
          </div>
        </section>

        <section className="user-options-paper__section-card user-options-paper__setting-card--danger">
          <Title
            level={5}
            style={{
              marginTop: 0,
              color: 'color-mix(in srgb, var(--lm-paper-danger-strong, var(--lm-paper-danger)) 82%, var(--lm-paper-text))',
            }}
          >
            危险区域
          </Title>
          <div style={settingsCardStyle}>
            <div style={settingsCardRowStyle}>
              <div style={settingsCardCopyStyle}>
                <div style={{ fontWeight: 600, color: 'color-mix(in srgb, var(--lm-paper-danger-strong, var(--lm-paper-danger)) 82%, var(--lm-paper-text))' }}>清除本地数据</div>
                <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--lm-paper-danger) 76%, var(--lm-paper-text-secondary))' }}>清除所有本地数据，但保留设置项。</div>
              </div>
              <DSButton
                intent="danger"
                mode="secondary"
                icon="trash"
                disabled={backupBusy}
                loading={backupBusy}
                onClick={onClearData}
              >
                清除所有数据
              </DSButton>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default UserOptionsDataTab;
