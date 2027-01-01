import React, { useRef } from 'react';
import type { UploadProps } from 'antd';
import { normalizeExportDir } from '../../utils/exportPath';
import type { AppSettings } from '../../types';
import { DSButton } from '../design-system';
import MobileLanSyncPanel from './MobileLanSyncPanel';
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';

export interface DataOverviewCounts {
  tasks: number;
  habits: number;
  journals: number;
  focusLogs: number;
}

interface UserOptionsDataTabProps {
  settings: AppSettings;
  dataCounts: DataOverviewCounts | null;
  search: SettingsSearchMatchState;
  visible?: boolean;
  mobileSyncRefreshKey?: string | number;
  sectionRef?: (node: HTMLElement | null) => void;
  backupBusy?: boolean;
  onSelectExportPath: () => void | Promise<void>;
  onResetExportPath: () => void;
  onExport: () => void | Promise<void>;
  onExportJson?: () => void | Promise<void>;
  onPickAndImport?: () => void | Promise<void>;
  useNativeImport?: boolean;
  onImport: UploadProps['beforeUpload'];
  onClearData: () => void;
}

const UserOptionsDataTab: React.FC<UserOptionsDataTabProps> = ({
  settings,
  dataCounts,
  search,
  visible,
  mobileSyncRefreshKey,
  sectionRef,
  backupBusy = false,
  onSelectExportPath,
  onResetExportPath,
  onExport,
  onExportJson,
  onPickAndImport,
  useNativeImport = false,
  onImport,
  onClearData,
}) => {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const normalizedExportPath = normalizeExportDir(settings.general.exportPath, {
    treatAsDirectory: true,
  });
  const overviewText = dataCounts
    ? `任务 ${dataCounts.tasks} 项 · 习惯 ${dataCounts.habits} 项 · 日记 ${dataCounts.journals} 篇 · 专注 ${dataCounts.focusLogs} 条`
    : '正在统计本机数据...';

  return (
    <SettingsSection
      id="data"
      title="数据与备份"
      hidden={!search.matchesSection('data')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="本机数据与导出位置" hidden={!search.matchesGroup('data-overview')}>
        <SettingsRow
          name="本机数据概览"
          description={<span className="data-counts">{overviewText}</span>}
          hidden={!search.matchesItem('data-overview')}
          control={null}
        />

        <SettingsRow
          name="默认导出目录"
          description={(
            <span
              className="path-display"
              data-testid="export-path-display"
              title={normalizedExportPath ?? undefined}
            >
              {normalizedExportPath || '未设置（导出时再选择）'}
            </span>
          )}
          stackNarrow
          hidden={!search.matchesItem('data-export-path')}
          controlClassName="btn-group"
          control={(
            <>
              <DSButton
                intent="solid"
                mode="outlined"
                icon="folder-open"
                disabled={backupBusy}
                onClick={() => void onSelectExportPath()}
              >
                选择目录
              </DSButton>
              {normalizedExportPath ? (
                <DSButton
                  intent="solid"
                  mode="outlined"
                  disabled={backupBusy}
                  onClick={onResetExportPath}
                >
                  恢复默认
                </DSButton>
              ) : null}
            </>
          )}
        />
      </SettingsGroup>

      <MobileLanSyncPanel
        search={search}
        disabled={backupBusy}
        visible={visible}
        statusRefreshKey={mobileSyncRefreshKey}
      />

      <SettingsGroup title="备份与恢复" hidden={!search.matchesGroup('data-backup')}>
        <SettingsRow
          name="导出本地备份"
          description="打包全部本地数据、笔记及常用偏好，不含 AI 接口密钥"
          stackNarrow
          hidden={!search.matchesItem('data-export')}
          controlClassName="btn-group"
          control={(
            <>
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
              {onExportJson ? (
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
              ) : null}
            </>
          )}
        />

        <SettingsRow
          name="导入备份恢复"
          description={
            useNativeImport
              ? '支持完整备份包（.zip）或 JSON 文件；恢复前会自动保留一份本机应急备份'
              : '仅支持 JSON 备份文件；导入会直接覆盖当前数据，建议先导出备份'
          }
          stackNarrow
          hidden={!search.matchesItem('data-import')}
          control={useNativeImport && onPickAndImport ? (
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
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".json"
                disabled={backupBusy}
                aria-hidden="true"
                tabIndex={-1}
                style={{ display: 'none' }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file || !onImport || backupBusy) return;
                  const rcFile = file as Parameters<NonNullable<UploadProps['beforeUpload']>>[0];
                  if (!rcFile.uid) {
                    try {
                      rcFile.uid = `import-${Date.now()}`;
                    } catch {
                      // Ignore if File instance is non-extensible in test mocks
                    }
                  }
                  void onImport(rcFile, [rcFile]);
                }}
              />
              <DSButton
                intent="solid"
                mode="outlined"
                icon="upload"
                disabled={backupBusy}
                onClick={() => importInputRef.current?.click()}
              >
                选择文件
              </DSButton>
            </>
          )}
        />
      </SettingsGroup>

      <SettingsGroup title="危险区域" danger hidden={!search.matchesGroup('data-danger')}>
        <SettingsRow
          name="清除所有本地数据"
          description="清除本机任务、习惯、专注、日记、健康、AI 对话与记忆及托管图片，保留应用设置、本地笔记工作区与应急备份。"
          danger
          stackNarrow
          hidden={!search.matchesItem('data-clear')}
          control={(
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
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsDataTab;
