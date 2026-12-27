import type { CSSProperties, RefObject } from 'react';
import { DSSwitch } from '../design-system';
import { ShieldIcon } from './aiWorkbenchIcons';
import {
  getPermissionPresetLabel,
  OUTBOUND_POLICY_OPTIONS,
  PERMISSION_PRESETS,
  resolveActivePermissionPreset,
  type AIPermissionPatch,
  type AIPermissionSnapshot,
} from './permissionPrivacyUtils';

export interface PermissionPrivacyPopoverProps {
  menuRef: RefObject<HTMLDivElement | null>;
  placement: 'top' | 'bottom';
  maxHeight: number;
  shiftX?: number;
  permissions: AIPermissionSnapshot;
  busy?: boolean;
  onChange: (patch: AIPermissionPatch) => void;
}

const SWITCH_ITEMS: ReadonlyArray<{
  key: Exclude<keyof AIPermissionSnapshot, 'outboundPolicy'>;
  label: string;
  hint: string;
}> = [
  { key: 'allowLocalRecordsRead', label: '允许读取本机记录', hint: '任务、课表、睡眠与饮食等' },
  { key: 'autoLowRiskWrites', label: '低风险动作直接写入', hint: '关闭后写入前也会先请你确认' },
  { key: 'allowWellnessWrites', label: '允许记录健康与作息', hint: '睡眠、饮食、饮水等写操作' },
  { key: 'notesReadOnly', label: '笔记仅只读', hint: '开启后禁止新建或追加本地笔记' },
  { key: 'enableWebSearch', label: '允许联网查询', hint: '需同时在设置里配置搜索服务' },
];

/** 输入栏独立「权限与隐私」弹出面板（#ai-perm-menu），实时读写 settings.ai。 */
export const PermissionPrivacyPopover = ({
  menuRef,
  placement,
  maxHeight,
  shiftX = 0,
  permissions,
  busy = false,
  onChange,
}: PermissionPrivacyPopoverProps) => {
  const activePreset = resolveActivePermissionPreset(permissions);

  return (
    <div
      id="ai-perm-menu"
      ref={menuRef}
      className="aiwb-composer-menu aiwb-composer-menu--left aiwb-perm-menu aiwb-scroll"
      data-testid="ai-perm-menu"
      data-placement={placement}
      style={{
        '--aiwb-popover-max-height': `${maxHeight}px`,
        ...(shiftX !== 0 ? { '--aiwb-popover-shift-x': `${shiftX}px` } : {}),
      } as CSSProperties}
      role="dialog"
      aria-label="权限与隐私"
    >
      <div className="aiwb-perm-menu__head">
        <span className="aiwb-perm-menu__title">
          <ShieldIcon size={14} strokeWidth={2} />
          <span>权限与隐私</span>
        </span>
        <span className="aiwb-perm-menu__badge" data-testid="ai-perm-active-preset">
          {getPermissionPresetLabel(activePreset)}
        </span>
      </div>

      <div className="aiwb-perm-presets" role="group" aria-label="权限预设">
        {PERMISSION_PRESETS.map((preset) => {
          const isSelected = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={`aiwb-perm-preset-btn${isSelected ? ' is-active' : ''}`}
              data-testid={`ai-perm-preset-${preset.id}`}
              aria-pressed={isSelected}
              disabled={busy}
              title={preset.description}
              onClick={() => onChange(preset.values)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="aiwb-composer-menu__sep" />

      <div className="aiwb-perm-switches" role="group" aria-label="细项权限开关">
        {SWITCH_ITEMS.map((item) => (
          <div key={item.key} className="aiwb-perm-row">
            <div className="aiwb-perm-row__text">
              <span className="aiwb-perm-row__label">{item.label}</span>
              <span className="aiwb-perm-row__hint">{item.hint}</span>
            </div>
            <DSSwitch
              checked={permissions[item.key]}
              disabled={busy}
              aria-label={item.label}
              data-testid={`ai-perm-switch-${item.key}`}
              onChange={(checked) => onChange({ [item.key]: checked })}
            />
          </div>
        ))}
      </div>

      <div className="aiwb-composer-menu__sep" />

      <div className="aiwb-perm-outbound" role="group" aria-label="资料外发策略">
        <span className="aiwb-perm-outbound__label">资料外发策略</span>
        <div className="aiwb-perm-outbound__options">
          {OUTBOUND_POLICY_OPTIONS.map((option) => {
            const isSelected = permissions.outboundPolicy === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`aiwb-perm-outbound__btn${isSelected ? ' is-active' : ''}`}
                data-testid={`ai-perm-outbound-${option.value}`}
                aria-pressed={isSelected}
                disabled={busy}
                title={option.hint}
                onClick={() => onChange({ outboundPolicy: option.value })}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
