import React from 'react';
import { Select } from 'antd';

import { DSButton, FigmaIcon } from '../../../components/design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../../../components/paper';

// 数据统计导出弹窗（决策 S-3：弹窗壳 1:1 复刻原型 stat-export-dialog，下拉仅保留真实存在的 PNG 通道）。
type StatExportModalProps = {
  open: boolean;
  exporting?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

const StatExportModal: React.FC<StatExportModalProps> = ({ open, exporting = false, onConfirm, onClose }) => (
  <PaperModal
    open={open}
    title="导出本周期统计总结"
    kind="form"
    size="compact"
    width={460}
    className="stat-export-modal"
    onClose={onClose}
    dataTestId="stat-export-modal"
    destroyOnHidden
    fixedFooter
    footer={(
      <div className="stat-export-modal__footer">
        <DSButton
          htmlType="button"
          mode="secondary"
          onClick={onClose}
          disabled={exporting}
        >
          关闭
        </DSButton>
        <DSButton
          htmlType="button"
          mode="primary"
          data-testid="stat-export-confirm"
          onClick={onConfirm}
          disabled={exporting}
          icon={<FigmaIcon name="check" size={14} aria-hidden />}
        >
          {exporting ? '正在导出…' : '确认导出'}
        </DSButton>
      </div>
    )}
  >
    <div className="stat-export-modal__field">
      <label htmlFor="stat-export-fmt">导出内容</label>
      <Select
        id="stat-export-fmt"
        value="png"
        style={{ width: '100%' }}
        classNames={selectClassNames}
        data-testid="stat-export-format"
        options={[{ value: 'png', label: '本周简洁数据长图（PNG）' }]}
        disabled={exporting}
      />
    </div>
  </PaperModal>
);

export default StatExportModal;
