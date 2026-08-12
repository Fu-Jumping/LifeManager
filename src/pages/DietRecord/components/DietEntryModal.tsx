import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Form, Input, Radio, TimePicker, Button, Select, Space, Typography, App, theme, InputNumber } from 'antd';
import { CameraOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { DietRecord, MealType, DietFeeling, FoodSource } from '../../../types';
import { saveDietRecord } from '../../../commands/wellness';
import { useAuthorizedLocalMediaUrl } from '../../../services/mediaAuthorization';
import { ICON_MAP } from '../../../utils/icons';
import {
  DIET_PLATE_PLACEHOLDER_ICON_NAME,
  FEELING_ICON_NAMES,
  MEAL_ICON_NAMES,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../../constants/diet';
import { filePathToLifeManagerFileUrl } from '../../../utils/urlUtils';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { GeneratedIcon } from '../../../components/generated-icons/GeneratedIcon';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import type { GeneratedIconName } from '../../../assets/generated-icons/generatedIconManifest';

const DietIconPicker = lazy(() => import('./DietIconPicker'));
const { Text } = Typography;
const dialogFallback = null;

interface DietEntryModalProps {
  visible: boolean;
  onClose: () => void;
  defaultDate?: string;
  initialValues?: Partial<DietRecord>;
}

const requireFeelingIconName = (value: DietFeeling): GeneratedIconName => {
  const iconName = FEELING_ICON_NAMES[value];
  if (!iconName) {
    throw new Error(`Missing generated diet feeling icon: ${value}`);
  }
  return iconName;
};

const FEELING_OPTIONS: { value: DietFeeling; label: string; iconName: GeneratedIconName }[] = [
  { value: 'hungry', label: '没吃饱', iconName: requireFeelingIconName('hungry') },
  { value: 'perfect', label: '正好', iconName: requireFeelingIconName('perfect') },
  { value: 'full', label: '饱了', iconName: requireFeelingIconName('full') },
  { value: 'stuffed', label: '太撑了', iconName: requireFeelingIconName('stuffed') },
  { value: 'greasy', label: '不好吃', iconName: requireFeelingIconName('greasy') },
  { value: 'light', label: '真好吃', iconName: requireFeelingIconName('light') },
];

const MEAL_TYPES = Object.entries(MEAL_LABELS).map(([value, label]) => {
  const mealType = value as MealType;
  return {
    value: mealType,
    label,
    iconName: MEAL_ICON_NAMES[mealType],
  };
});

const TAG_OPTIONS = Object.entries(TAG_LABELS).map(([value, label]) => ({
  value: value as FoodSource,
  label
}));

const DietEntryModal: React.FC<DietEntryModalProps> = ({ visible, onClose, defaultDate, initialValues }) => {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [imagePath, setImagePath] = useState<string | undefined>(initialValues?.image);
  const [loading, setLoading] = useState(false);
  const [isIconPickerVisible, setIsIconPickerVisible] = useState(false);
  const [selectedIcons, setSelectedIcons] = useState<string[]>([]);
  const authorizedImageUrl = useAuthorizedLocalMediaUrl(imagePath);

  useEffect(() => {
    if (visible) {
      if (initialValues) {
        form.setFieldsValue({
          ...initialValues,
          time: dayjs(initialValues.time, 'HH:mm'),
        });
        setImagePath(initialValues.image);
        
        // Handle icon migration: prefer icons array, fallback to single icon wrapped in array
        if (initialValues.icons && initialValues.icons.length > 0) {
          setSelectedIcons(initialValues.icons);
        } else if (initialValues.icon) {
          setSelectedIcons([initialValues.icon]);
        } else {
          setSelectedIcons([]);
        }
      } else {
        // Auto-select meal type based on current time
        const hour = dayjs().hour();
        let type: MealType = 'snack';
        if (hour >= 5 && hour < 10) type = 'breakfast';
        else if (hour >= 10 && hour < 15) type = 'lunch';
        else if (hour >= 15 && hour < 21) type = 'dinner';
        
        form.setFieldsValue({
          date: defaultDate || dayjs().format('YYYY-MM-DD'),
          time: dayjs(),
          type,
          tags: [],
          feeling: 'perfect',
          cost: undefined,
        });
        setImagePath(undefined);
        setSelectedIcons([]);
      }
    }
  }, [visible, initialValues, defaultDate, form]);

  const handleSelectImage = async () => {
    if (window.electronAPI?.selectMedia) {
      try {
        const result = await window.electronAPI.selectMedia({ kind: 'background' }); // reuse existing API
        if (!result.canceled && result.filePaths.length > 0) {
          const path = result.filePaths[0];
          setImagePath(filePathToLifeManagerFileUrl(path));
        }
      } catch (error) {
        console.error('Failed to select image:', error);
        message.error('选择图片失败');
      }
    } else {
      // Fallback for browser dev
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) {
          const url = URL.createObjectURL(file);
          setImagePath(url);
        }
      };
      input.click();
    }
  };

  const handleSubmit = async (values: any) => {
    try {
      setLoading(true);
      const nowIso = new Date().toISOString();
      
      const record: DietRecord = {
        id: initialValues?.id || uuidv4(),
        date: defaultDate || dayjs().format('YYYY-MM-DD'),
        time: values.time.format('HH:mm'),
        type: values.type,
        name: values.name,
        image: imagePath,
        icons: selectedIcons, // Save array
        icon: selectedIcons.length > 0 ? selectedIcons[0] : undefined, // Backward compatibility
        tags: values.tags,
        feeling: values.feeling,
        cost: values.cost,
        createdAt: initialValues?.createdAt || nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      await saveDietRecord(record);
      message.success('记录已保存');
      onClose();
    } catch (error) {
      console.error('Failed to save diet record:', error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  const timePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

  return (
    <>
    <Form form={form} component={false} />
    <GreenhouseModal
      title={initialValues ? "编辑饮食记录" : "记一笔饮食"}
      open={visible}
      subtitle={defaultDate ?? dayjs().format('YYYY-MM-DD')}
      onClose={onClose}
      kind="form"
      size="compact"
      width={500}
      fixedFooter
      closeLabel="关闭饮食记录"
      dataTestId="diet-entry-greenhouse-modal"
      footer={[
        <Button key="cancel" onClick={onClose} disabled={loading}>
          取消
        </Button>,
        <Button key="submit" type="primary" loading={loading} onClick={() => form.submit()}>
          保存
        </Button>,
      ]}
    >
      <Form form={form} layout="vertical" className="greenhouse-modal-form-stack diet-entry-greenhouse-form" onFinish={handleSubmit}>
        <section className="greenhouse-modal-section-card">
        <div className="greenhouse-modal-form-row">
          <Form.Item name="time" label="时间" rules={[{ required: true }]} style={{ flex: 1 }}>
            <TimePicker format="HH:mm" style={{ width: '100%' }} classNames={timePickerClassNames} />
          </Form.Item>
          <Form.Item name="type" label="餐次" rules={[{ required: true }]} style={{ flex: 2 }}>
            <Select classNames={selectClassNames}>
              {MEAL_TYPES.map(t => (
                <Select.Option key={t.value} value={t.value}>
                  <IconLabel name={t.iconName} label={t.label} size={14} />
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        </div>
        </section>

        <section className="greenhouse-modal-section-card">
        <Form.Item label="吃了什么" required style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <div 
              onClick={() => setIsIconPickerVisible(true)}
              style={{
                width: 100, // Significantly larger
                height: 80, // Taller
                borderRadius: 12,
                border: `2px dashed ${token.colorBorder}`, // Make it look like a placeholder/add area
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                background: token.colorBgContainer,
                flexShrink: 0,
                transition: 'all 0.2s',
                position: 'relative',
                overflow: 'hidden'
              }}
              title="点击配置餐盘图标"
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = token.colorPrimary;
                e.currentTarget.style.background = token.colorBgTextHover;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = token.colorBorder;
                e.currentTarget.style.background = token.colorBgContainer;
              }}
            >
              {selectedIcons.length > 0 ? (
                <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {selectedIcons.slice(0, 3).map((icon, index) => {
                     const IconComp = ICON_MAP[icon];
                     if (!IconComp) return null;
                     return (
                       <div key={icon} style={{
                         position: 'absolute',
                         left: 16 + (index * 16), // Adjusted spacing for larger button
                         zIndex: index,
                         background: token.colorBgContainer,
                         borderRadius: '50%',
                         boxShadow: '-2px 0 4px rgba(0,0,0,0.1)',
                         padding: 4
                       }}>
                         <IconComp size={28} color={token.colorText} />
                       </div>
                     );
                  })}
                  {selectedIcons.length > 3 && (
                    <div style={{
                       position: 'absolute',
                       right: 4,
                       bottom: 4,
                       fontSize: 10,
                       background: token.colorPrimary,
                       color: 'white',
                       borderRadius: '8px',
                       padding: '2px 6px',
                       fontWeight: 'bold'
                    }}>+{selectedIcons.length - 3}</div>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                   <GeneratedIcon
                     name={DIET_PLATE_PLACEHOLDER_ICON_NAME}
                     size={28}
                     label="配置餐盘"
                     decorative
                   />
                   <span style={{ fontSize: 10, color: token.colorTextSecondary }}>配置餐盘</span>
                </div>
              )}
            </div>
            <Form.Item name="name" noStyle rules={[{ required: true, message: '请输入食物名称' }]}>
              <Input placeholder="例如：食堂二楼黄焖鸡" allowClear style={{ flex: 1 }} />
            </Form.Item>
          </div>
        </Form.Item>
        </section>

        <section className="greenhouse-modal-section-card">
        <Form.Item label="照片" style={{ marginBottom: 0 }}>
          {imagePath ? (
            <div style={{ position: 'relative', width: '100%', height: 200, borderRadius: 8, overflow: 'hidden', border: `1px solid ${token.colorBorder}` }}>
              <img src={authorizedImageUrl} alt="food" style={{ width: '100%', height: '100%', objectFit: 'contain', background: token.colorBgLayout }} />
              <div 
                style={{ 
                  position: 'absolute', 
                  top: 8, 
                  right: 8, 
                  background: 'rgba(0,0,0,0.5)', 
                  borderRadius: '50%', 
                  padding: 8, 
                  cursor: 'pointer',
                  color: 'white',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 32,
                  height: 32
                }}
                onClick={() => setImagePath(undefined)}
              >
                <DeleteOutlined />
              </div>
            </div>
          ) : (
            <div 
              onClick={handleSelectImage}
              style={{ 
                width: '100%', 
                height: 120, 
                border: `1px dashed ${token.colorBorder}`, 
                borderRadius: 8, 
                display: 'flex', 
                flexDirection: 'column',
                alignItems: 'center', 
                justifyContent: 'center',
                cursor: 'pointer',
                background: token.colorBgContainer,
                transition: 'all 0.3s'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = token.colorPrimary;
                e.currentTarget.style.background = token.colorBgTextHover;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = token.colorBorder;
                e.currentTarget.style.background = token.colorBgContainer;
              }}
            >
              <CameraOutlined style={{ fontSize: 24, color: token.colorTextSecondary, marginBottom: 8 }} />
              <Text type="secondary">点击上传/拍摄照片</Text>
            </div>
          )}
        </Form.Item>
        </section>

        <section className="greenhouse-modal-section-card">
          <div className="greenhouse-modal-form-row">
            <Form.Item name="tags" label="标签">
              <Select mode="tags" placeholder="选择或输入标签" options={TAG_OPTIONS} classNames={selectClassNames} />
            </Form.Item>

            <Form.Item name="cost" label="花费 (元)">
              <InputNumber style={{ width: '100%' }} placeholder="输入金额" min={0} precision={2} />
            </Form.Item>
          </div>
        </section>

        <section className="greenhouse-modal-section-card">
        <Form.Item name="feeling" label="吃完感觉如何" style={{ marginBottom: 0 }}>
          <Radio.Group style={{ width: '100%', display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            {FEELING_OPTIONS.map(opt => (
              <Radio.Button 
                key={opt.value} 
                value={opt.value} 
                style={{ 
                  flex: 1, 
                  textAlign: 'center', 
                  padding: '8px 4px', 
                  height: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  lineHeight: 1.2
                }}
              >
                <GeneratedIcon name={opt.iconName} size={24} label={opt.label} decorative style={{ marginBottom: 4 }} />
                <div style={{ fontSize: 12 }}>{opt.label}</div>
              </Radio.Button>
            ))}
          </Radio.Group>
        </Form.Item>
        </section>
      </Form>
      
      {isIconPickerVisible ? (
        <Suspense fallback={dialogFallback}>
          <DietIconPicker
            visible={isIconPickerVisible}
            onClose={() => setIsIconPickerVisible(false)}
            value={selectedIcons}
            onChange={setSelectedIcons}
          />
        </Suspense>
      ) : null}
    </GreenhouseModal>
    </>
  );
};

export default DietEntryModal;
