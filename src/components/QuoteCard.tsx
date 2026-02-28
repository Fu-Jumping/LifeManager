import React from 'react';
import { Card, Typography, Tooltip, message } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import { useDailyQuote } from '../hooks/useAphorism';

const { Paragraph } = Typography;

const QuoteCard: React.FC = () => {
  const quote = useDailyQuote();

  const handleCopy = () => {
    navigator.clipboard.writeText(quote);
    message.success('已复制到剪贴板');
  };

  return (
    <Card 
      variant="borderless"
      style={{ 
        marginBottom: 16, 
        background: 'linear-gradient(135deg, #fdfbf7 0%, #fff 100%)', // Paper texture feel
        borderRadius: 12,
        boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
      }}
      styles={{ body: { padding: '16px 24px', position: 'relative', overflow: 'hidden' } }}
    >
      <div style={{ 
        position: 'absolute', 
        top: -20, 
        left: 10, 
        fontSize: 100, 
        color: 'rgba(0,0,0,0.04)', 
        fontFamily: 'serif',
        userSelect: 'none',
        pointerEvents: 'none',
        lineHeight: 1
      }}>
        “
      </div>
      <div style={{ display: 'flex', alignItems: 'center', position: 'relative', zIndex: 1, gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Paragraph 
            ellipsis={{ tooltip: true }}
            style={{ 
              fontSize: 14, 
              fontFamily: '"Georgia", "Times New Roman", "Songti SC", "SimSun", serif', 
              color: '#374151',
              margin: 0,
              lineHeight: 1.6,
              fontStyle: 'italic',
              whiteSpace: 'nowrap'
            }}
          >
            {quote}
          </Paragraph>
        </div>
        
        <Tooltip title="复制">
          <CopyOutlined onClick={handleCopy} style={{ cursor: 'pointer', fontSize: 14, color: '#9ca3af', flexShrink: 0 }} />
        </Tooltip>
      </div>
    </Card>
  );
};

export default QuoteCard;
