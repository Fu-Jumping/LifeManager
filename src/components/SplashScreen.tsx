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
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    // 启动动画序列：延长展示时间，让动画更从容
    const timer = setTimeout(() => {
      setIsExiting(true);
      setTimeout(onFinish, 1200); // 预留1200ms给退出动画
    }, 4500);

    return () => clearTimeout(timer);
  }, [onFinish]);

  // Framer Motion 动画变体 (Variants)
  const containerVariants = {
    hidden: { opacity: 1 },
    exit: { 
      opacity: 0,
      scale: 1.05,
      filter: "blur(4px)",
      transition: { duration: 1.2, ease: "easeInOut" } 
    }
  };

  const treeContainerVariants = {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: 0.3, // 错开执行每个元素的动画，放慢节奏
        delayChildren: 0.2,   // 初始延迟
      }
    }
  };

  const drawVariants = {
    hidden: { pathLength: 0, opacity: 0 },
    visible: { 
      pathLength: 1, 
      opacity: 1,
      transition: { duration: 2.0, ease: [0.25, 0.1, 0.25, 1] } // 平滑的贝塞尔曲线，绘制更慢
    }
  };

  const leafVariants = {
    hidden: { scale: 0, opacity: 0 },
    visible: { 
      scale: 1, 
      opacity: 1,
      transition: { type: "spring", stiffness: 80, damping: 14, mass: 1 } // 降低硬度，增加阻尼，使弹簧效果更柔和缓慢
    }
  };

  // 叶子轻微呼吸动画（浮动）
  const floatVariants = {
    hidden: {},
    visible: {
      y: [0, -4, 0],
      transition: {
        y: {
          duration: 4, // 呼吸更慢
          repeat: Infinity,
          ease: "easeInOut",
          delay: 2.5 // 等待叶子完全长出
        }
      }
    }
  };

  const textContainerVariants = {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: 0.4, // 文字逐行出现更慢
        delayChildren: 2.0, // 等待树木绘制得差不多再显示
      }
    }
  };

  const textItemVariants = {
    hidden: { opacity: 0, y: 20, filter: "blur(4px)" },
    visible: { 
      opacity: 1, 
      y: 0, 
      filter: "blur(0px)",
      transition: { duration: 1.2, ease: [0.21, 0.47, 0.32, 0.98] } // 文字浮现更缓慢丝滑
    }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate={isExiting ? "exit" : "hidden"}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'linear-gradient(135deg, var(--color-bg-layout) 0%, var(--color-bg-subtle) 100%)', // 使用主题变量
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: isExiting ? 'none' : 'auto',
        willChange: 'opacity, transform, filter' // 提示浏览器提前优化
      }}
    >
      <div style={{ position: 'relative', width: 300, height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: -40 }}>
        {/* SVG 树木动画 */}
        <motion.svg 
            width="200" 
            height="200" 
            viewBox="0 0 200 200" 
            fill="none" 
            xmlns="http://www.w3.org/2000/svg"
            variants={treeContainerVariants}
            initial="hidden"
            animate="visible"
            style={{ willChange: 'transform' }}
        >
            {/* 土壤 */}
            <motion.path 
                d="M85 180 C95 185 105 185 115 180" 
                stroke="#78350f" 
                strokeWidth="4" 
                strokeLinecap="round"
                variants={drawVariants}
                style={{ willChange: 'stroke-dashoffset' }}
            />
            
            {/* 树干 */}
            <motion.path 
                d="M100 180 V100" 
                stroke="#92400e" 
                strokeWidth="8" 
                strokeLinecap="round" 
                variants={drawVariants}
                style={{ willChange: 'stroke-dashoffset' }}
            />
            
            {/* 树枝 */}
            <motion.path 
                d="M100 140 L75 115" 
                stroke="#92400e" 
                strokeWidth="6" 
                strokeLinecap="round" 
                variants={drawVariants}
                style={{ willChange: 'stroke-dashoffset' }}
            />
            <motion.path 
                d="M100 115 L125 90" 
                stroke="#92400e" 
                strokeWidth="6" 
                strokeLinecap="round" 
                variants={drawVariants}
                style={{ willChange: 'stroke-dashoffset' }}
            />
            
            {/* 树叶 */}
            <motion.g variants={floatVariants} style={{ transformOrigin: "100px 80px" }}>
              <motion.circle cx="100" cy="80" r="40" fill="var(--color-primary)" variants={leafVariants} style={{ transformOrigin: "100px 80px", willChange: 'transform, opacity' }} />
            </motion.g>
            <motion.g variants={floatVariants} style={{ transformOrigin: "70px 90px" }}>
              <motion.circle cx="70" cy="90" r="30" fill="var(--color-primary-hover)" variants={leafVariants} style={{ transformOrigin: "70px 90px", willChange: 'transform, opacity' }} />
            </motion.g>
            <motion.g variants={floatVariants} style={{ transformOrigin: "130px 90px" }}>
              <motion.circle cx="130" cy="90" r="30" fill="var(--color-primary-hover)" variants={leafVariants} style={{ transformOrigin: "130px 90px", willChange: 'transform, opacity' }} />
            </motion.g>
            <motion.g variants={floatVariants} style={{ transformOrigin: "100px 50px" }}>
              <motion.circle cx="100" cy="50" r="35" fill="var(--color-window-btn)" variants={leafVariants} style={{ transformOrigin: "100px 50px", willChange: 'transform, opacity' }} />
            </motion.g>
        </motion.svg>
      </div>

      <motion.div
        variants={textContainerVariants}
        initial="hidden"
        animate="visible"
        style={{ marginTop: 0, textAlign: 'center', width: '100%', padding: '0 40px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
      >
        <motion.div variants={textItemVariants} style={{ willChange: 'transform, opacity, filter' }}>
            <Space size={12} align="center" style={{ marginBottom: 16 }}>
                <img src={appIconUrl} width={48} height={48} style={{ borderRadius: 12, boxShadow: '0 8px 16px var(--color-shadow)' }} alt="Logo" />
                <Text style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)', letterSpacing: '1px' }}>LifeManager</Text>
            </Space>
        </motion.div>

        <motion.div variants={textItemVariants} style={{ width: '100%', display: 'flex', justifyContent: 'center', willChange: 'transform, opacity, filter' }}>
            <Title level={2} style={{ 
                color: 'var(--color-text-main)', 
                fontFamily: '"Noto Serif SC", "Songti SC", serif',
                fontWeight: 700,
                marginBottom: 8,
                fontSize: 32,
                whiteSpace: 'nowrap',
                textShadow: '0 2px 10px var(--color-shadow)'
            }}>
                “{coreSpirit}”
            </Title>
        </motion.div>
      </motion.div>
    </motion.div>
  );
};

export default SplashScreen;
