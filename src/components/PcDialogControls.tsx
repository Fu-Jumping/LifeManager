/**
 * 原型弹窗语言桥接控件（决策 P-5：三弹窗保留字段不裁剪，内部按原型弹窗观感桥接）。
 * PcColorSwatchField：受控色板，替代下拉选色；值协议与原 Select 一致（string）。
 * 样式类 pc-dlg-swatches / pc-dlg-swatch 来自 src/styles/paper-overlays.css（原型行 16886-16906）。
 */
import React from 'react';
import { ConfigProvider } from 'antd';

export interface PcColorSwatchOption {
  color: string;
  name: string;
}

interface PcColorSwatchFieldProps {
  value?: string;
  onChange?: (value: string) => void;
  options: PcColorSwatchOption[];
  ariaLabel?: string;
  disabled?: boolean;
}

export const PcColorSwatchField: React.FC<PcColorSwatchFieldProps> = ({
  value,
  onChange,
  options,
  ariaLabel,
  disabled,
}) => {
  const { componentDisabled } = ConfigProvider.useConfig();
  const isDisabled = Boolean(disabled ?? componentDisabled);

  return (
    <div className="pc-dlg-swatches" role="group" aria-label={ariaLabel || '标识色'}>
      {options.map(({ color, name }) => (
        <button
          key={color}
          type="button"
          className="pc-dlg-swatch"
          disabled={isDisabled}
          style={{ background: color }}
          aria-pressed={value === color}
          aria-label={name}
          title={name}
          data-testid={`pc-color-swatch-${color.replace('#', '')}`}
          onClick={() => {
            if (!isDisabled) {
              onChange?.(color);
            }
          }}
        />
      ))}
    </div>
  );
};

export default PcColorSwatchField;
