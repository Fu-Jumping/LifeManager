import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { describe, expect, it, vi } from 'vitest';
import {
  GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  GreenhouseModal,
  greenhouseModalDecorLevels,
  greenhouseModalFloatingPanelClassNames,
} from './index';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('GreenhouseModal', () => {
  it('渲染统一温室弹窗外壳、标题栏、内容区和关闭按钮', () => {
    const onClose = vi.fn();

    render(
      <GreenhouseModal open title="新建任务" onClose={onClose} kind="form">
        <div>任务内容</div>
      </GreenhouseModal>,
    );

    expect(screen.getByTestId('greenhouse-modal-shell')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '新建任务' })).toBeInTheDocument();
    expect(screen.getByText('新建任务')).toBeInTheDocument();
    expect(screen.getByText('任务内容')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭弹窗' })).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__header')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__body')).toHaveClass('transient-scrollbars');
    expect(document.querySelector('.greenhouse-modal__texture')).toBeInTheDocument();

    const assetDecors = Array.from(document.querySelectorAll('.greenhouse-modal__asset-decor'));
    expect(assetDecors).toHaveLength(4);
    expect(assetDecors.map((item) => item.getAttribute('src'))).toEqual(
      expect.arrayContaining([
        expect.stringContaining('mq4ok10q-8ue51ig.png'),
        expect.stringContaining('mq4ok10q-lxa2a5n.png'),
        expect.stringContaining('mq4ok10q-4p7fht7.png'),
        expect.stringContaining('mq4ok10q-zg034dt.png'),
      ]),
    );
    expect(assetDecors.map((item) => item.getAttribute('src')).join(' ')).not.toContain('vine-curl-small.png');
    expect(assetDecors.map((item) => item.getAttribute('src')).join(' ')).not.toContain('mq4ok10q-mudwp3s.png');
    expect(assetDecors.map((item) => item.getAttribute('data-greenhouse-modal-decor-anchor'))).toEqual([
      'top-right',
      'right-edge',
      'bottom-left',
      'bottom-right',
    ]);

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('标题栏按钮按顺序渲染，并把危险操作隔开', () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    render(
      <GreenhouseModal
        open
        title="任务详情"
        onClose={vi.fn()}
        headerActions={[
          { key: 'edit', label: '编辑任务', icon: <EditOutlined />, onClick: onEdit },
          { key: 'delete', label: '删除任务', icon: <DeleteOutlined />, onClick: onDelete, danger: true },
        ]}
      >
        <div>详情内容</div>
      </GreenhouseModal>,
    );

    const actions = Array.from(document.querySelectorAll('.greenhouse-modal__header-action'));
    expect(actions.map((item) => item.getAttribute('aria-label'))).toEqual(['编辑任务', '删除任务', '关闭弹窗']);
    expect(document.querySelector('.greenhouse-modal__danger-divider')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除任务' })).toHaveClass('greenhouse-modal__header-action--danger');

    const editButton = screen.getByRole('button', { name: '编辑任务' });
    editButton.focus();
    expect(editButton).toHaveFocus();
    fireEvent.click(editButton);
    fireEvent.click(screen.getByRole('button', { name: '删除任务' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('固定底部操作区与内容区分开渲染', () => {
    render(
      <GreenhouseModal
        open
        title="编辑任务"
        onClose={vi.fn()}
        fixedFooter
        footer={<button type="button">保存任务</button>}
      >
        <div>表单内容</div>
      </GreenhouseModal>,
    );

    expect(document.querySelector('.greenhouse-modal--fixed-footer')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__footer')).toContainElement(screen.getByText('保存任务'));
    expect(document.querySelector('.greenhouse-modal__body')).toContainElement(screen.getByText('表单内容'));
  });

  it('提供浮在弹窗上方的小面板统一样式类名和装饰等级', () => {
    expect(GREENHOUSE_MODAL_FLOATING_PANEL_CLASS).toBe('greenhouse-modal-floating-panel');
    expect(greenhouseModalFloatingPanelClassNames).toEqual({
      select: 'greenhouse-modal-floating-panel',
      datePicker: 'greenhouse-modal-floating-panel',
      dropdown: 'greenhouse-modal-floating-panel',
      tooltip: 'greenhouse-modal-floating-panel',
      popconfirm: 'greenhouse-modal-floating-panel',
    });
    expect(greenhouseModalDecorLevels).toEqual(['none', 'soft', 'medium']);
  });

  it('使用温室专用打开动效，避免回退到默认放大效果', () => {
    render(
      <GreenhouseModal open title="动效检查" onClose={vi.fn()}>
        <div>内容</div>
      </GreenhouseModal>,
    );

    const modal = document.querySelector('.greenhouse-modal');
    expect(modal).toHaveClass('greenhouse-modal--motion-stable');
    expect(modal).not.toHaveClass('ant-zoom-enter');
    expect(modal).not.toHaveClass('ant-zoom-appear');
  });
});
