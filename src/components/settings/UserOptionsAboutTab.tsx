import React from 'react';
import { Space, Typography } from 'antd';

const { Title, Text, Paragraph } = Typography;

const tabContentStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

interface UserOptionsAboutTabProps {
  appIconUrl: string;
  appVersion: string;
  coreSpirit: string;
}

const UserOptionsAboutTab: React.FC<UserOptionsAboutTabProps> = ({
  appIconUrl,
  appVersion,
  coreSpirit,
}) => {
  return (
    <div style={tabContentStyle}>
      <div
        className="user-options-paper__section-card"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          maxWidth: 540,
          padding: '28px 24px',
        }}
      >
        <img
          src={appIconUrl}
          alt="Logo"
          style={{
            width: 84,
            height: 84,
            borderRadius: 20,
            marginBottom: 16,
            boxShadow: 'var(--lm-paper-shadow-card)',
          }}
        />
        <Title level={3} style={{ margin: 0, color: 'var(--lm-paper-accent-strong)' }}>
          LifeManager
        </Title>
        <Text type="secondary" style={{ marginBottom: 24, fontVariantNumeric: 'tabular-nums' }}>
          v{appVersion}
        </Text>

        <div
          className="user-options-paper__about-quote"
          style={{
            padding: '24px',
            width: '100%',
            maxWidth: 460,
            textAlign: 'center',
            marginBottom: 24,
          }}
        >
          <Paragraph
            style={{
              margin: 0,
              color: 'var(--lm-paper-accent-strong)',
              fontFamily: '"Noto Serif SC", serif',
              fontWeight: 600,
              fontSize: 18,
              fontStyle: 'italic',
            }}
          >
            “{coreSpirit}”
          </Paragraph>
        </div>

        <Space orientation="vertical" align="center" size={4}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            陪伴你的个人成长与日常记录
          </Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            © 2026 付jumping
          </Text>
        </Space>
      </div>
    </div>
  );
};

export default UserOptionsAboutTab;
