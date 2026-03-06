import React, { useEffect, useState } from 'react';
import { Typography } from 'antd';
import { useRandomQuote } from '../hooks/useAphorism';

const { Text } = Typography;

interface FocusQuoteProps {
  visible: boolean;
  color?: string;
  shadow?: boolean;
}

const FOCUS_CATEGORIES = ['focus', 'grit', 'challenge'];

const FocusQuote: React.FC<FocusQuoteProps> = ({ visible, color, shadow }) => {
  const { quote, refresh } = useRandomQuote(FOCUS_CATEGORIES);
  const [opacity, setOpacity] = useState(0);

  useEffect(() => {
    if (visible) {
      refresh(); // Get a new quote when becoming visible
      const timer = setTimeout(() => setOpacity(1), 500); // Delay fade in
      return () => clearTimeout(timer);
    } else {
      setOpacity(0);
    }
  }, [visible, refresh]);

  if (!visible) return null;

  return (
    <div 
      style={{ 
        marginTop: 32, 
        textAlign: 'center', 
        opacity, 
        transition: 'opacity 1s ease-in-out',
        maxWidth: '80%',
        margin: '32px auto 0'
      }}
    >
      <Text 
        style={{ 
          fontSize: 16, 
          fontFamily: '"Georgia", "Times New Roman", "Songti SC", "SimSun", serif', 
          color: color ?? 'rgba(255,255,255,0.7)',
          letterSpacing: 0.5,
          cursor: 'pointer',
          textShadow: shadow ? '0 1px 3px rgba(0,0,0,0.8)' : 'none'
        }}
        onClick={refresh}
        title="点击切换"
      >
        {quote}
      </Text>
    </div>
  );
};

export default FocusQuote;
