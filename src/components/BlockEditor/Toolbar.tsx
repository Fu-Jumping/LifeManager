import React from 'react';
import { 
  BoldOutlined, 
  UnorderedListOutlined, 
  OrderedListOutlined, 
  CheckSquareOutlined, 
  FileImageOutlined,
  FontSizeOutlined
} from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import type { BlockType } from '../../utils/markdownUtils';

interface ToolbarProps {
  onToggleType: (type: BlockType) => void;
  onToggleBold: () => void;
  onAddImage: () => void | Promise<void>;
  currentType: BlockType | null;
  activeFormats?: string[];
}

const Toolbar: React.FC<ToolbarProps> = ({ onToggleType, onToggleBold, onAddImage, currentType, activeFormats = [] }) => {
  const isBold = activeFormats.includes('bold');

  return (
    <div className="block-editor-toolbar" style={{ padding: '4px 8px', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      <Tooltip title="普通文本">
        <Button 
          aria-label="normal-text"
          size="small"
          type={!currentType || currentType === 'p' ? 'primary' : 'text'}
          icon={<FontSizeOutlined />}
          onClick={() => onToggleType('p')}
        />
      </Tooltip>
      <Tooltip title="加粗 (Ctrl+B)">
        <Button 
          size="small"
          type={isBold ? 'primary' : 'text'}
          icon={<BoldOutlined />}
          onClick={onToggleBold}
        />
      </Tooltip>
      <Tooltip title="标题 1">
        <Button 
          size="small"
          style={{ padding: '0 4px', minWidth: 'auto' }}
          type={currentType === 'h1' ? 'primary' : 'text'}
          onClick={() => onToggleType('h1')}
        >
          H1
        </Button>
      </Tooltip>
      <Tooltip title="标题 2">
        <Button 
          size="small"
          style={{ padding: '0 4px', minWidth: 'auto' }}
          type={currentType === 'h2' ? 'primary' : 'text'}
          onClick={() => onToggleType('h2')}
        >
          H2
        </Button>
      </Tooltip>
      <Tooltip title="标题 3">
        <Button 
          size="small"
          style={{ padding: '0 4px', minWidth: 'auto' }}
          type={currentType === 'h3' ? 'primary' : 'text'}
          onClick={() => onToggleType('h3')}
        >
          H3
        </Button>
      </Tooltip>
      
      <Tooltip title="无序列表">
        <Button 
          aria-label="bullet-list"
          size="small"
          type={currentType === 'ul' ? 'primary' : 'text'}
          icon={<UnorderedListOutlined />}
          onClick={() => onToggleType('ul')}
        />
      </Tooltip>
      <Tooltip title="有序列表">
        <Button 
          aria-label="ordered-list"
          size="small"
          type={currentType === 'ol' ? 'primary' : 'text'}
          icon={<OrderedListOutlined />}
          onClick={() => onToggleType('ol')}
        />
      </Tooltip>
      <Tooltip title="待办列表">
        <Button 
          aria-label="todo-list"
          size="small"
          type={currentType === 'checkbox' ? 'primary' : 'text'}
          icon={<CheckSquareOutlined />}
          onClick={() => onToggleType('checkbox')}
        />
      </Tooltip>

      <Tooltip title="插入图片">
        <Button 
          size="small"
          type="text"
          icon={<FileImageOutlined />}
          onClick={onAddImage}
        />
      </Tooltip>
    </div>
  );
};

export default Toolbar;
