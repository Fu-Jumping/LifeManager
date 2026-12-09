import React, { useState, useEffect } from 'react';
import { List } from 'antd';
import { DSButton, DSGhostButton, DSInput } from './design-system';

interface SimpleTaskListProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

const SimpleTaskList: React.FC<SimpleTaskListProps> = ({ value, onChange, placeholder = '添加任务...' }) => {
  const [inputValue, setInputValue] = useState('');
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    // Sync internal state with external string value (newline separated)
    if (value) {
      setItems(value.split('\n').filter(line => line.trim()));
    } else {
      setItems([]);
    }
  }, [value]);

  const handleAdd = () => {
    if (!inputValue.trim()) return;
    const newItems = [...items, inputValue.trim()];
    setItems(newItems);
    onChange(newItems.join('\n'));
    setInputValue('');
  };

  const handleDelete = (index: number) => {
    const newItems = items.filter((_, i) => i !== index);
    setItems(newItems);
    onChange(newItems.join('\n'));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAdd();
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
        <DSInput
          placeholder={placeholder}
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          wrapperClassName="flex-1"
          style={{ width: '100%' }}
        />
        <DSButton intent="themed" mode="primary" icon="plus" onClick={handleAdd}>添加</DSButton>
      </div>
      
      <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--lm-ds-border-separator)', borderRadius: 8, padding: 8 }}>
        <List
          size="small"
          dataSource={items}
          renderItem={(item, index) => (
            <List.Item
              actions={[
                <DSGhostButton
                  key="delete"
                  size="sm"
                  iconOnly
                  intent="danger"
                  icon="trash"
                  aria-label="删除任务项"
                  onClick={() => handleDelete(index)}
                />
              ]}
            >
              {item.replace(/^[-*]\s/, '')}
            </List.Item>
          )}
        />
      </div>
    </div>
  );
};

export default SimpleTaskList;
