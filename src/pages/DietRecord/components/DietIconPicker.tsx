import React, { useState, useMemo } from 'react';
import { Input, Tabs, Button, Empty, message, theme } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { DIET_ICON_CATEGORIES } from '../../../data/dietIcons';
import { ICON_MAP } from '../../../utils/icons';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { PaperModal } from '../../../components/paper';

interface DietIconPickerProps {
  visible: boolean;
  onClose: () => void;
  value?: string[];
  onChange: (iconNames: string[]) => void;
}

const DietIconPicker: React.FC<DietIconPickerProps> = ({ visible, onClose, value = [], onChange }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [tempSelected, setTempSelected] = useState<string[]>(value || []);
  const { token } = theme.useToken();
  const iconGridScrollbar = useTransientScrollbar();

  // Sync internal state with props when opening
  React.useEffect(() => {
    if (visible) {
      setTempSelected(value || []);
    }
  }, [visible, value]);

  const handleToggle = (iconId: string) => {
    setTempSelected(prev => {
      if (prev.includes(iconId)) {
        return prev.filter(id => id !== iconId);
      } else {
        // Limit max icons to 5
        if (prev.length >= 5) {
          message.warning('最多只能选择5个图标哦');
          return prev;
        }
        return [...prev, iconId];
      }
    });
  };

  const handleConfirm = () => {
    onChange(tempSelected);
    onClose();
  };

  const filteredCategories = useMemo(() => {
    if (!searchTerm) return DIET_ICON_CATEGORIES;

    const lowerTerm = searchTerm.toLowerCase();
    return DIET_ICON_CATEGORIES.map(category => ({
      ...category,
      icons: category.icons.filter(icon => 
        icon.name.toLowerCase().includes(lowerTerm) || 
        icon.label.includes(lowerTerm)
      )
    })).filter(category => category.icons.length > 0);
  }, [searchTerm]);

  const renderIconGrid = (icons: typeof DIET_ICON_CATEGORIES[0]['icons']) => (
    <div
      className={`greenhouse-modal-icon-grid ${iconGridScrollbar.scrollbarClassName}`}
      onScroll={iconGridScrollbar.handleScroll}
    >
      {icons.map(icon => {
        const IconComponent = ICON_MAP[icon.id];
        if (!IconComponent) return null;

        const isSelected = tempSelected.includes(icon.id);
        const index = tempSelected.indexOf(icon.id);
        
        return (
          <div
            key={icon.id}
            onClick={() => handleToggle(icon.id)}
            className={`greenhouse-modal-icon-tile diet-icon-item${isSelected ? ' is-selected' : ''}`}
            style={{
              borderColor: isSelected ? token.colorPrimary : undefined,
            }}
          >
            {isSelected && (
              <div style={{
                position: 'absolute',
                top: 4,
                right: 4,
                background: token.colorPrimary,
                color: 'white',
                borderRadius: '50%',
                width: 16,
                height: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 10
              }}>
                {index + 1}
              </div>
            )}
            <div style={{ fontSize: 24, marginBottom: 4, color: isSelected ? token.colorPrimary : token.colorText }}>
              <IconComponent size={24} />
            </div>
            <span style={{ 
              fontSize: 12, 
              color: token.colorTextSecondary,
              textAlign: 'center',
              width: '100%',
              // Allow text wrapping
              whiteSpace: 'normal',
              lineHeight: 1.2,
              height: 28, // Fixed height for 2 lines
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              {icon.label}
            </span>
          </div>
        );
      })}
    </div>
  );

  return (
    <PaperModal
      className="diet-icon-picker-paper-modal"
      title="配置你的餐盘 (可多选)"
      open={visible}
      subtitle="最多选择 5 个图标"
      onClose={onClose}
      kind="form"
      size="wide"
      width={800}
      fixedFooter
      closeLabel="关闭餐盘图标选择"
      dataTestId="diet-icon-picker-paper-modal"
      stackLevel={2}
      footer={[
        <Button key="cancel" onClick={onClose}>取消</Button>,
        <Button key="ok" type="primary" onClick={handleConfirm} disabled={tempSelected.length === 0}>
          确认 ({tempSelected.length})
        </Button>
      ]}
    >
      <div className="paper-modal-form-stack diet-icon-picker-paper">
        <section className="paper-modal-section-card">
          <Input
            prefix={<SearchOutlined />}
            placeholder="搜索图标（支持中英文）..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            allowClear
          />
        </section>
      
      {searchTerm ? (
        filteredCategories.length > 0 ? (
          <div
            className={`greenhouse-modal-scroll-panel ${iconGridScrollbar.scrollbarClassName}`}
            onScroll={iconGridScrollbar.handleScroll}
          >
            {filteredCategories.map(category => (
              <div key={category.id} style={{ marginBottom: 16 }}>
                <div style={{ 
                  fontWeight: 'bold', 
                  marginBottom: 8, 
                  color: token.colorText,
                  paddingLeft: 4,
                  borderLeft: `3px solid ${token.colorPrimary}`
                }}>
                  {category.name}
                </div>
                {renderIconGrid(category.icons)}
              </div>
            ))}
          </div>
        ) : (
          <Empty description="未找到匹配图标" />
        )
      ) : (
        <Tabs
          defaultActiveKey="staples"
          items={DIET_ICON_CATEGORIES.map(category => ({
            key: category.id,
            label: category.name,
            children: renderIconGrid(category.icons)
          }))}
          style={{ height: 450 }}
        />
      )}
      </div>
    </PaperModal>
  );
};

export default DietIconPicker;
