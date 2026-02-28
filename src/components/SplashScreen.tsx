import React, { useEffect, useState } from 'react';
import { Typography, Space } from 'antd';
import { motion } from 'framer-motion';
import { useCoreSpirit } from '../hooks/useAphorism';
import appIconUrl from '../assets/logo.ico';

const { Title, Text } = Typography;

interface SplashScreenProps {
  onFinish: () => void;
}

const SplashScreen: React.FC<SplashScreenProps> = ({ onFinish }) => {
  const coreSpirit = useCoreSpirit();
  const [stage, setStage] = useState(0); // 0: seed, 1: sprout, 2: tree, 3: text, 4: finish

  useEffect(() => {
    // Animation sequence
    const timers: ReturnType<typeof setTimeout>[] = [];
    
    timers.push(setTimeout(() => setStage(1), 500)); // Sprout appears
    timers.push(setTimeout(() => setStage(2), 1200)); // Tree grows
    timers.push(setTimeout(() => setStage(3), 2000)); // Text fades in
    timers.push(setTimeout(() => {
        setStage(4);
        setTimeout(onFinish, 800); // Fade out whole screen
    }, 4000));

    return () => timers.forEach(clearTimeout);
  }, [onFinish]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: stage === 4 ? 0 : 1 }}
      transition={{ duration: 0.8 }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: '#F0FDF4', // Very light green background
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: stage === 4 ? 'none' : 'auto'
      }}
    >
      <div style={{ position: 'relative', width: 300, height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: -40 }}>
        {/* SVG Tree Animation */}
        <svg width="200" height="200" viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg">
            {/* Stage 0-1: Seed & Soil - Fades out when tree appears */}
            <motion.g
                animate={{ opacity: stage >= 2 ? 0 : 1 }}
                transition={{ duration: 0.5 }}
            >
                <motion.path 
                    d="M90 180 C90 180 100 190 110 180" 
                    stroke="#78350f" 
                    strokeWidth="4" 
                    strokeLinecap="round"
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: stage >= 0 ? 1 : 0, opacity: stage >= 0 ? 1 : 0 }}
                    transition={{ duration: 0.5 }}
                />
                
                {/* Sprout */}
                <motion.path
                    d="M100 180 V150"
                    stroke="#10B981"
                    strokeWidth="4"
                    strokeLinecap="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: stage >= 1 ? 1 : 0 }}
                    transition={{ duration: 0.8 }}
                />
                <motion.path
                    d="M100 150 Q90 140 80 145"
                    stroke="#10B981"
                    strokeWidth="4"
                    strokeLinecap="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: stage >= 1 ? 1 : 0 }}
                    transition={{ duration: 0.5, delay: 0.5 }}
                />
                <motion.path
                    d="M100 150 Q110 140 120 145"
                    stroke="#10B981"
                    strokeWidth="4"
                    strokeLinecap="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: stage >= 1 ? 1 : 0 }}
                    transition={{ duration: 0.5, delay: 0.5 }}
                />
            </motion.g>

            {/* Stage 2: Full Tree Overlay */}
            {stage >= 2 && (
                <motion.g
                    initial={{ opacity: 0, scale: 0.8, transformOrigin: "bottom center" }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 1, ease: "easeOut" }}
                >
                    {/* Trunk */}
                    <path d="M100 180 V100" stroke="#92400e" strokeWidth="8" strokeLinecap="round" />
                    <path d="M100 140 L80 120" stroke="#92400e" strokeWidth="6" strokeLinecap="round" />
                    <path d="M100 120 L120 100" stroke="#92400e" strokeWidth="6" strokeLinecap="round" />
                    
                    {/* Leaves - Geometric/Flat Design */}
                    <circle cx="100" cy="80" r="40" fill="#059669" />
                    <circle cx="70" cy="90" r="30" fill="#10B981" />
                    <circle cx="130" cy="90" r="30" fill="#10B981" />
                    <circle cx="100" cy="50" r="35" fill="#34d399" />
                </motion.g>
            )}
        </svg>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: stage >= 3 ? 1 : 0, y: stage >= 3 ? 0 : 20 }}
        transition={{ duration: 0.8 }}
        style={{ marginTop: 0, textAlign: 'center', width: '100%', padding: '0 40px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
      >
        <Space size={12} align="center" style={{ marginBottom: 16 }}>
            <img src={appIconUrl} width={48} height={48} style={{ borderRadius: 12 }} />
            <Text style={{ fontSize: 24, fontWeight: 600, color: '#064E3B', letterSpacing: 1 }}>LifeManager</Text>
        </Space>

        <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
            <Title level={2} style={{ 
                color: '#064E3B', 
                fontFamily: '"Noto Serif SC", "Songti SC", serif',
                fontWeight: 700,
                marginBottom: 8,
                fontSize: 32,
                whiteSpace: 'nowrap'
            }}>
                “{coreSpirit}”
            </Title>
        </div>
      </motion.div>
    </motion.div>
  );
};

export default SplashScreen;
