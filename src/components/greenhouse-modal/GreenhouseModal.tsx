import React, { useEffect, useId, useMemo, useRef } from 'react';
import { Button, Modal, Tooltip } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import type { ButtonProps } from 'antd';
import modalBottomLeavesUrl from '../../assets/figma-greenhouse/task-manager/mq4ok10q-4p7fht7.png';
import modalTopTrailingUrl from '../../assets/figma-greenhouse/task-manager/mq4ok10q-8ue51ig.png';
import modalRightVineUrl from '../../assets/figma-greenhouse/task-manager/mq4ok10q-lxa2a5n.png';
import modalCornerBloomUrl from '../../assets/figma-greenhouse/task-manager/mq4ok10q-zg034dt.png';
import { greenhouseModalFloatingPanelClassNames } from './greenhouseModalDecor';
import './GreenhouseModal.css';

export type GreenhouseModalKind = 'form' | 'detail' | 'recycle';
export type GreenhouseModalSize = 'compact' | 'standard' | 'wide';
export type GreenhouseModalDecorLevel = 'none' | 'soft' | 'medium';

export interface GreenhouseModalAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  wrapButton?: (button: React.ReactElement) => React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  loading?: boolean;
  tooltip?: string;
  ariaLabel?: string;
  buttonProps?: Omit<ButtonProps, 'children' | 'icon' | 'onClick' | 'danger' | 'disabled' | 'loading' | 'aria-label'>;
}

export interface GreenhouseModalProps {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  onClose: () => void;
  kind?: GreenhouseModalKind;
  size?: GreenhouseModalSize;
  width?: number | string;
  fixedFooter?: boolean;
  footer?: React.ReactNode;
  headerActions?: GreenhouseModalAction[];
  decorLevel?: GreenhouseModalDecorLevel;
  readonly?: boolean;
  stackLevel?: 1 | 2;
  className?: string;
  bodyClassName?: string;
  destroyOnHidden?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  dataTestId?: string;
  zIndex?: number;
  closeLabel?: string;
}

const SIZE_WIDTH: Record<GreenhouseModalSize, number> = {
  compact: 680,
  standard: 760,
  wide: 920,
};

const GREENHOUSE_MODAL_MOTION_NAME = 'greenhouse-modal-motion';

const GREENHOUSE_MODAL_ASSET_DECORS = [
  {
    key: 'top-trailing',
    src: modalTopTrailingUrl,
    anchor: 'top-right',
    className: 'greenhouse-modal__asset-decor--top-trailing',
  },
  {
    key: 'right-vine',
    src: modalRightVineUrl,
    anchor: 'right-edge',
    className: 'greenhouse-modal__asset-decor--right-vine',
  },
  {
    key: 'bottom-leaves',
    src: modalBottomLeavesUrl,
    anchor: 'bottom-left',
    className: 'greenhouse-modal__asset-decor--bottom-leaves',
  },
  {
    key: 'corner-bloom',
    src: modalCornerBloomUrl,
    anchor: 'bottom-right',
    className: 'greenhouse-modal__asset-decor--corner-bloom',
  },
] as const;

const mergeClassNames = (...values: Array<string | false | null | undefined>) =>
  values.filter(Boolean).join(' ');

const renderHeaderAction = (action: GreenhouseModalAction) => {
  const button = (
    <Button
      key={action.key}
      {...action.buttonProps}
      type="text"
      shape="circle"
      icon={action.icon}
      danger={action.danger}
      disabled={action.disabled}
      loading={action.loading}
      onClick={action.onClick}
      aria-label={action.ariaLabel || action.label}
      className={mergeClassNames(
        'greenhouse-modal__header-action',
        action.danger && 'greenhouse-modal__header-action--danger',
        action.buttonProps?.className,
      )}
    />
  );

  const buttonWithTooltip = (
    <Tooltip
      key={action.key}
      title={action.tooltip || action.label}
      placement="bottom"
      classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
    >
      {button}
    </Tooltip>
  );

  return action.wrapButton ? action.wrapButton(buttonWithTooltip) : buttonWithTooltip;
};

const GreenhouseModal: React.FC<GreenhouseModalProps> = ({
  open,
  title,
  subtitle,
  children,
  onClose,
  kind = 'detail',
  size = 'standard',
  width,
  fixedFooter = false,
  footer,
  headerActions = [],
  decorLevel = 'medium',
  readonly = false,
  stackLevel = 1,
  className,
  bodyClassName,
  destroyOnHidden = true,
  maskClosable = true,
  keyboard = true,
  dataTestId,
  zIndex,
  closeLabel = '关闭弹窗',
}) => {
  const normalActions = useMemo(() => headerActions.filter((action) => !action.danger), [headerActions]);
  const dangerActions = useMemo(() => headerActions.filter((action) => action.danger), [headerActions]);
  const titleId = useId();
  const shellRef = useRef<HTMLElement | null>(null);

  const resolvedWidth = width ?? SIZE_WIDTH[size];
  const stackClass = stackLevel === 2 ? 'greenhouse-modal--stack-top' : 'greenhouse-modal--stack-base';

  useEffect(() => {
    if (!open) return undefined;

    const dialog = shellRef.current?.closest('[role="dialog"]');
    if (!dialog) return undefined;

    dialog.setAttribute('aria-labelledby', titleId);

    return () => {
      if (dialog.getAttribute('aria-labelledby') === titleId) {
        dialog.removeAttribute('aria-labelledby');
      }
    };
  }, [open, titleId]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={null}
      width={resolvedWidth}
      centered
      destroyOnHidden={destroyOnHidden}
      maskClosable={maskClosable}
      keyboard={keyboard}
      closable={false}
      zIndex={zIndex}
      transitionName={GREENHOUSE_MODAL_MOTION_NAME}
      rootClassName="greenhouse-modal-root"
      className={mergeClassNames(
        'greenhouse-modal',
        'greenhouse-modal--motion-stable',
        `greenhouse-modal--${kind}`,
        `greenhouse-modal--${size}`,
        `greenhouse-modal--decor-${decorLevel}`,
        fixedFooter && 'greenhouse-modal--fixed-footer',
        readonly && 'greenhouse-modal--readonly',
        stackClass,
        className,
      )}
      styles={{ body: { padding: 0 } }}
    >
      <section ref={shellRef} className="greenhouse-modal__shell" data-testid={dataTestId || 'greenhouse-modal-shell'}>
        <div className="greenhouse-modal__texture" aria-hidden="true" />
        <div className="greenhouse-modal__leaf-shadow greenhouse-modal__leaf-shadow--top" aria-hidden="true" />
        <div className="greenhouse-modal__leaf-shadow greenhouse-modal__leaf-shadow--bottom" aria-hidden="true" />
        <div className="greenhouse-modal__vine greenhouse-modal__vine--top-left" aria-hidden="true" />
        <div className="greenhouse-modal__vine greenhouse-modal__vine--bottom-right" aria-hidden="true" />
        <div className="greenhouse-modal__asset-layer" aria-hidden="true">
          {GREENHOUSE_MODAL_ASSET_DECORS.map((asset) => (
            <img
              key={asset.key}
              src={asset.src}
              alt=""
              draggable={false}
              data-greenhouse-modal-decor-anchor={asset.anchor}
              className={mergeClassNames('greenhouse-modal__asset-decor', asset.className)}
            />
          ))}
        </div>

        <header className="greenhouse-modal__header">
          <div className="greenhouse-modal__title-group">
            <div id={titleId} className="greenhouse-modal__title">{title}</div>
            {subtitle ? <div className="greenhouse-modal__subtitle">{subtitle}</div> : null}
          </div>

          <div className="greenhouse-modal__header-actions" aria-label="弹窗操作">
            {normalActions.map(renderHeaderAction)}
            {dangerActions.length > 0 ? <span className="greenhouse-modal__danger-divider" aria-hidden="true" /> : null}
            {dangerActions.map(renderHeaderAction)}
            <Tooltip
              title={closeLabel}
              placement="bottom"
              classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
            >
              <Button
                type="text"
                shape="circle"
                icon={<CloseOutlined />}
                onClick={onClose}
                aria-label={closeLabel}
                className="greenhouse-modal__header-action greenhouse-modal__header-action--close"
              />
            </Tooltip>
          </div>
        </header>

        <div className={mergeClassNames('greenhouse-modal__body transient-scrollbars', bodyClassName)}>
          {children}
        </div>

        {fixedFooter && footer ? <footer className="greenhouse-modal__footer">{footer}</footer> : null}
      </section>
    </Modal>
  );
};

export default GreenhouseModal;
