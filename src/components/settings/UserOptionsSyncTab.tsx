import React from 'react';
import { Alert, Button, Form, Input, Space, Switch, Typography } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { AlertProps, FormInstance } from 'antd';
import type { SyncShellState } from '../../services/syncManager';
import type { RegisteredDeviceDiagnostics } from '../../services/deviceDiagnostics';

const { Title, Text } = Typography;

const tabContentStyle: React.CSSProperties = {
  padding: '0 20px 8px',
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
};

const previewCardStyle: React.CSSProperties = {
  background: 'var(--color-bg-subtle)',
  borderRadius: 14,
  border: '1px solid var(--color-border-light)',
  padding: 16,
  minHeight: 148,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

interface UserOptionsSyncTabProps {
  form: FormInstance;
  syncShellState: SyncShellState | null;
  syncing: boolean;
  authActionLoading: boolean;
  authSessionDraft: string;
  deviceDiagnosticsLoading: boolean;
  deviceDiagnosticsError: string | null;
  registeredDevices: RegisteredDeviceDiagnostics[];
  removingDeviceId: string | null;
  canLoadDeviceDiagnostics: boolean;
  currentDeviceMissingFromRegisteredList: boolean;
  currentDeviceWithoutCursor: RegisteredDeviceDiagnostics | null;
  remoteDeviceAheadOfCurrent: RegisteredDeviceDiagnostics | null;
  remoteDevicesWithoutCursor: RegisteredDeviceDiagnostics[];
  devicesWithStaleHeartbeat: RegisteredDeviceDiagnostics[];
  formatAuthPhaseLabel: (state: SyncShellState | null) => string;
  formatSyncTime: (value?: string | null) => string;
  formatDeviceCursorSummary: (device: RegisteredDeviceDiagnostics) => string;
  formatDeviceNames: (devices: RegisteredDeviceDiagnostics[]) => string;
  onToggleSyncEnabled: (checked: boolean) => void;
  onManualSync: () => void;
  onAuthSessionDraftChange: (value: string) => void;
  onImportAuthSession: () => void;
  onClearAuthSession: () => void;
  onRefreshDeviceDiagnostics: () => void;
  onResetCurrentDeviceRegistration: (deviceId: string) => void;
  onRemoveDevice: (deviceId: string) => void;
}

const getAuthActionGuidance = (
  authPhase: SyncShellState['authPhase'] | undefined,
): {
  type: AlertProps['type'];
  title: string;
  description: string;
  primaryActionLabel: string;
} => {
  switch (authPhase) {
    case 'refresh-needed':
      return {
        type: 'warning',
        title: '登录态待刷新',
        description: '登录态接近过期，请尽快更新登录态。',
        primaryActionLabel: '更新登录态',
      };
    case 'expired':
      return {
        type: 'error',
        title: '登录态已过期',
        description: '登录态已过期，请重新导入登录态。',
        primaryActionLabel: '重新导入登录态',
      };
    case 'active':
      return {
        type: 'success',
        title: '登录态可用',
        description: '如需切换账号或更新 token，可重新导入登录态。',
        primaryActionLabel: '更新登录态',
      };
    case 'empty':
    default:
      return {
        type: 'info',
        title: '尚未建立登录态',
        description: '请先导入登录态后再执行同步。',
        primaryActionLabel: '导入登录态',
      };
  }
};

const UserOptionsSyncTab: React.FC<UserOptionsSyncTabProps> = ({
  form,
  syncShellState,
  syncing,
  authActionLoading,
  authSessionDraft,
  deviceDiagnosticsLoading,
  deviceDiagnosticsError,
  registeredDevices,
  removingDeviceId,
  canLoadDeviceDiagnostics,
  currentDeviceMissingFromRegisteredList,
  currentDeviceWithoutCursor,
  remoteDeviceAheadOfCurrent,
  remoteDevicesWithoutCursor,
  devicesWithStaleHeartbeat,
  formatAuthPhaseLabel,
  formatSyncTime,
  formatDeviceCursorSummary,
  formatDeviceNames,
  onToggleSyncEnabled,
  onManualSync,
  onAuthSessionDraftChange,
  onImportAuthSession,
  onClearAuthSession,
  onRefreshDeviceDiagnostics,
  onResetCurrentDeviceRegistration,
  onRemoveDevice,
}) => {
  const authActionGuidance = getAuthActionGuidance(syncShellState?.authPhase);

  return (
    <div style={tabContentStyle}>
      <Space orientation="vertical" size="large" style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          title="这里已经接入设备注册、推送、拉取与本地应用的第一条同步闭环。"
          description="同步服务地址属于当前设备本地配置。首次手动同步时，如果设备尚未注册，会在同一次同步流程里自动完成注册。"
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 12,
          }}
        >
          <div style={previewCardStyle}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              账号状态
            </Text>
            <Text strong>{formatAuthPhaseLabel(syncShellState)}</Text>
            <Text type="secondary">当前认证阶段：{syncShellState?.authPhase ?? '未知'}</Text>
          </div>
          <div style={previewCardStyle}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              设备状态
            </Text>
            <Text strong>
              {syncShellState?.devicePhase === 'registered'
                ? '已注册'
                : syncShellState?.devicePhase === 'needs-registration'
                  ? '待注册'
                  : '未登录'}
            </Text>
            <Text type="secondary">{syncShellState?.deviceId ?? '设备 ID 加载中'}</Text>
          </div>
          <div style={previewCardStyle}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              最近同步
            </Text>
            <Text strong>{formatSyncTime(syncShellState?.lastSuccessfulSyncAt)}</Text>
            <Text type="secondary">待推记录估计：{syncShellState?.pendingOutboxCount ?? 0}</Text>
          </div>
        </div>

        <Form form={form} layout="vertical">
          <Form.Item
            name="syncServerBaseUrl"
            label="同步服务地址"
            extra="例如 http://127.0.0.1:3100/api，当前仅保存在本机，不参与跨设备同步。"
          >
            <Input placeholder="输入同步服务地址" />
          </Form.Item>
          <Form.Item label="开启云同步">
            <Switch
              checked={syncShellState?.syncEnabled ?? false}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              onChange={(checked) => {
                onToggleSyncEnabled(checked);
              }}
            />
          </Form.Item>
        </Form>

        <div
          style={{
            background: 'var(--color-bg-subtle)',
            padding: 16,
            borderRadius: 12,
            border: '1px solid var(--color-border-light)',
          }}
        >
          <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>手动同步</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                最近拉取：{formatSyncTime(syncShellState?.lastPullAt)}，最近推送：
                {formatSyncTime(syncShellState?.lastPushAt)}
              </div>
            </div>
            <Button
              type="primary"
              onClick={onManualSync}
              disabled={!syncShellState?.canSync || syncing}
              loading={syncing}
            >
              手动同步
            </Button>
          </Space>
        </div>

        <div
          style={{
            background: 'var(--color-bg-subtle)',
            padding: 16,
            borderRadius: 12,
            border: '1px solid var(--color-border-light)',
          }}
        >
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type={authActionGuidance.type}
              showIcon
              title={authActionGuidance.title}
              description={authActionGuidance.description}
            />
            <Form layout="vertical">
              <Form.Item
                label="登录态 JSON"
                extra='支持 AuthSessionInput 结构，至少包含 `userId` 和 `accessToken`。'
              >
                <Input.TextArea
                  aria-label="登录态 JSON"
                  value={authSessionDraft}
                  onChange={(event) => {
                    onAuthSessionDraftChange(event.target.value);
                  }}
                  autoSize={{ minRows: 4, maxRows: 8 }}
                  placeholder='{"userId":"user-1","accessToken":"token"}'
                />
              </Form.Item>
            </Form>
            <Space>
              <Button
                type="primary"
                onClick={onImportAuthSession}
                loading={authActionLoading}
                disabled={!authSessionDraft.trim() || authActionLoading}
              >
                {authActionGuidance.primaryActionLabel}
              </Button>
              <Button
                onClick={onClearAuthSession}
                disabled={syncShellState?.authPhase === 'empty' || authActionLoading}
              >
                清除登录态
              </Button>
            </Space>
          </Space>
        </div>

        {!syncShellState?.canSync ? (
          <Alert
            type="warning"
            showIcon
            title="暂不可同步"
            description={
              syncShellState?.authPhase === 'empty'
                ? '需要先建立登录态。'
                : !syncShellState?.serverConfigured
                  ? '请先保存同步服务地址。'
                  : '请先开启同步开关。'
            }
          />
        ) : null}

        {syncShellState?.devicePhase === 'needs-registration' && syncShellState.canSync ? (
          <Alert
            type="success"
            showIcon
            title="首次同步会自动注册当前设备"
            description="不需要单独执行设备注册；点击“手动同步”后会在同一链路里完成注册与首轮推送、拉取。"
          />
        ) : null}

        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div>
              <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>
                已登记设备
              </Title>
              <Text type="secondary">
                这里展示当前账号下的设备心跳与默认同步游标，用于排查多设备同步状态。
              </Text>
            </div>
            {canLoadDeviceDiagnostics ? (
              <Button onClick={onRefreshDeviceDiagnostics} loading={deviceDiagnosticsLoading}>
                刷新设备诊断
              </Button>
            ) : null}
          </div>

          <div style={{ marginTop: 12 }}>
            {!syncShellState?.serverConfigured ? (
              <Alert type="info" showIcon title="保存同步服务地址后可查看设备诊断" />
            ) : syncShellState.authPhase === 'empty' ? (
              <Alert type="info" showIcon title="登录后可查看设备诊断" />
            ) : syncShellState.authPhase === 'expired' ? (
              <Alert
                type="warning"
                showIcon
                title="登录态已过期"
                description="请先刷新或重新建立登录态，再查看设备心跳与同步游标。"
              />
            ) : deviceDiagnosticsLoading ? (
              <Alert type="info" showIcon title="正在加载设备诊断信息" />
            ) : deviceDiagnosticsError ? (
              <Alert
                type="warning"
                showIcon
                title="设备诊断暂不可用"
                description={deviceDiagnosticsError}
              />
            ) : registeredDevices.length === 0 ? (
              <Alert
                type="info"
                showIcon
                title="当前账号下还没有已登记设备"
                description="完成一次设备注册后，这里会显示设备心跳与同步游标。"
              />
            ) : (
              <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
                {currentDeviceMissingFromRegisteredList ? (
                  <Alert
                    type="warning"
                    showIcon
                    title="当前设备暂未出现在服务端设备列表"
                    description="这通常表示服务端已经丢失当前设备登记信息；可以先手动同步一次，客户端会自动补做当前设备的重新登记。"
                  />
                ) : null}

                {remoteDeviceAheadOfCurrent ? (
                  <Alert
                    type="info"
                    showIcon
                    title="检测到其他设备的同步进度比当前设备更新"
                    description={`可优先检查 ${remoteDeviceAheadOfCurrent.deviceId}，确认当前设备是否需要再执行一次手动同步。`}
                  />
                ) : null}

                {syncShellState?.devicePhase === 'registered' && currentDeviceWithoutCursor ? (
                  <Alert
                    type="warning"
                    showIcon
                    title="当前设备还没有服务端同步游标"
                    description="这通常表示当前设备虽然已经登记，但还没完成一次成功的拉取记录；建议先执行一次手动同步，确认服务端已经记录当前设备的默认游标。"
                  />
                ) : null}

                {remoteDevicesWithoutCursor.length > 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    title="以下设备已登记但还没有服务端同步游标"
                    description={`${formatDeviceNames(remoteDevicesWithoutCursor)} 可能只完成了登录或设备登记，还没完成首轮同步；如仍在使用，可在对应设备上执行一次手动同步。`}
                  />
                ) : null}

                {devicesWithStaleHeartbeat.length > 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    title="以下设备最近心跳明显落后于当前最新设备"
                    description={`${formatDeviceNames(devicesWithStaleHeartbeat)} 可能已经长期未打开、登录态失效，或不再使用；可先在对应设备上确认是否还需要同步，必要时直接移除旧设备。`}
                  />
                ) : null}

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 12,
                  }}
                >
                  {registeredDevices.map((device) => (
                    <div key={device.deviceId} style={previewCardStyle}>
                      <Text strong>{device.deviceId}</Text>
                      <Text type="secondary">
                        {device.deviceId === syncShellState?.deviceId ? '当前设备' : '已登记设备'}
                        {device.platform ? ` · ${device.platform}` : ''}
                        {device.appVersion ? ` · ${device.appVersion}` : ''}
                      </Text>
                      <Text type="secondary">最近心跳：{formatSyncTime(device.lastSeenAt)}</Text>
                      <Text type="secondary">注册时间：{formatSyncTime(device.registeredAt)}</Text>
                      <Text type="secondary">最近游标：{formatDeviceCursorSummary(device)}</Text>
                      {device.syncCursor ? (
                        <Text type="secondary">
                          游标记录时间：{formatSyncTime(device.syncCursor.recordedAt)}
                        </Text>
                      ) : null}
                      {device.deviceId === syncShellState?.deviceId ? (
                        <div style={{ marginTop: 'auto', paddingTop: 8 }}>
                          <Button
                            size="small"
                            aria-label={`重置当前设备登记 ${device.deviceId}`}
                            onClick={() => onResetCurrentDeviceRegistration(device.deviceId)}
                          >
                            重置当前设备登记
                          </Button>
                        </div>
                      ) : null}
                      {device.deviceId !== syncShellState?.deviceId ? (
                        <div style={{ marginTop: 'auto', paddingTop: 8 }}>
                          <Button
                            danger
                            size="small"
                            icon={<DeleteOutlined />}
                            aria-label={`移除设备 ${device.deviceId}`}
                            loading={removingDeviceId === device.deviceId}
                            onClick={() => onRemoveDevice(device.deviceId)}
                          >
                            移除设备
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </Space>
            )}
          </div>
        </div>
      </Space>
    </div>
  );
};

export default UserOptionsSyncTab;
