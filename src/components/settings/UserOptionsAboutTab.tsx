import React from 'react';
import { Space, Typography } from 'antd';

const { Title, Text, Paragraph } = Typography;

const tabContentStyle: React.CSSProperties = {
  padding: '0 20px 8px',
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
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
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100%',
          padding: '24px 0',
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
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
          }}
        />
        <Title level={3} style={{ margin: 0, color: 'var(--color-primary)' }}>
          LifeManager
        </Title>
        <Text type="secondary" style={{ marginBottom: 24 }}>
          v{appVersion}
        </Text>

        <div
          style={{
            background: 'var(--color-bg-layout)',
            padding: '24px',
            borderRadius: 16,
            width: '100%',
            maxWidth: 460,
            textAlign: 'center',
            marginBottom: 24,
            border: '1px solid var(--color-border)',
          }}
        >
          <Paragraph
            style={{
              margin: 0,
              color: 'var(--color-primary)',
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
            Designed for Personal Growth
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
