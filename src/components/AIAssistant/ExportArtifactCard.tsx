import { useState } from 'react';
import { DSButton, DSTag, FigmaIcon } from '../design-system';
import type { AgentExportArtifact } from '../../types/aiAgent';
import { toUserFriendlyErrorMessage } from '../../shared/ai/userFacingCopy';
import './ExportArtifactCard.css';

export interface ExportArtifactCardProps {
  artifact: AgentExportArtifact;
}

const SAFE_THUMBNAIL_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

const formatArtifactByteSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
};

const resolveFriendlyArtifactError = (
  errorCode: string | undefined,
  errorMessage: string | undefined,
  fallback: string,
): string => {
  if (errorCode === 'FOCUS_LOCKED') {
    return errorMessage?.trim() || '当前处于专注锁定期间，暂无法打开外部图片或文件夹';
  }
  if (errorCode === 'FILE_MISSING' || errorCode === 'NOT_FOUND') {
    return '该导出图片文件已被移动、删除或撤销，暂时无法打开';
  }
  if (errorCode === 'HASH_MISMATCH' || errorCode === 'SIZE_MISMATCH') {
    return '该导出图片内容已被修改，出于安全保护已取消直接打开';
  }
  if (errorMessage?.trim()) {
    return toUserFriendlyErrorMessage(errorMessage, fallback);
  }
  return fallback;
};

/**
 * 聊天消息流中的总结图导出成果卡片：
 * 展示缩略图预览、模板徽标、日期范围、文件名、目录摘要、图片尺寸，
 * 并通过 artifactId 白名单通道提供「打开图片」与「打开所在文件夹」操作。
 */
export const ExportArtifactCard = ({ artifact }: ExportArtifactCardProps) => {
  const [busyAction, setBusyAction] = useState<'open' | 'reveal' | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [thumbBroken, setThumbBroken] = useState(false);

  const hasValidThumbnail =
    !thumbBroken
    && typeof artifact.thumbnailDataUrl === 'string'
    && SAFE_THUMBNAIL_DATA_URL_RE.test(artifact.thumbnailDataUrl.trim());

  const dimensionLabel =
    Number.isFinite(artifact.width)
    && Number.isFinite(artifact.height)
    && artifact.width > 0
    && artifact.height > 0
      ? `${artifact.width} × ${artifact.height} px`
      : '';
  const sizeLabel = formatArtifactByteSize(artifact.byteSize);

  const runArtifactAction = async (action: 'open' | 'reveal') => {
    if (busyAction !== null) {
      return;
    }
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    const handler = action === 'open' ? api?.aiOpenExportArtifact : api?.aiRevealExportArtifact;
    if (typeof handler !== 'function') {
      setFeedbackMessage('当前环境暂不支持打开本地导出文件，请在桌面客户端中操作');
      return;
    }

    setBusyAction(action);
    setFeedbackMessage(null);
    try {
      const result = await handler(artifact.artifactId);
      if (!result?.ok) {
        setFeedbackMessage(
          resolveFriendlyArtifactError(
            result?.errorCode,
            result?.errorMessage,
            action === 'open' ? '打开导出图片失败，请稍后重试' : '打开所在文件夹失败，请稍后重试',
          ),
        );
      }
    } catch (error) {
      setFeedbackMessage(
        toUserFriendlyErrorMessage(
          error,
          action === 'open' ? '打开导出图片失败，请稍后重试' : '打开所在文件夹失败，请稍后重试',
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section
      className="lm-export-artifact-card"
      aria-label={`导出成果 ${artifact.templateLabel} ${artifact.fileName}`}
      data-testid={`ai-export-artifact-card-${artifact.artifactId}`}
    >
      <div className="lm-export-artifact-card__body">
        <button
          type="button"
          className="lm-export-artifact-card__thumb-btn"
          data-testid="ai-export-artifact-thumb"
          aria-label={`打开${artifact.templateLabel}图片`}
          disabled={busyAction !== null}
          onClick={() => void runArtifactAction('open')}
        >
          {hasValidThumbnail ? (
            <img
              className="lm-export-artifact-card__thumb-img"
              src={artifact.thumbnailDataUrl}
              alt={`${artifact.templateLabel} ${artifact.rangeLabel}`}
              onError={() => setThumbBroken(true)}
            />
          ) : (
            <span className="lm-export-artifact-card__thumb-placeholder" aria-hidden="true">
              <FigmaIcon name="file-image" size={28} />
            </span>
          )}
          <span className="lm-export-artifact-card__thumb-badge" aria-hidden="true">
            <FigmaIcon name="external-link" size={13} />
          </span>
        </button>

        <div className="lm-export-artifact-card__info">
          <div className="lm-export-artifact-card__meta-row">
            <DSTag color="themed" size="sm">
              {artifact.templateLabel}
            </DSTag>
            <span className="lm-export-artifact-card__range">{artifact.rangeLabel}</span>
          </div>

          <div className="lm-export-artifact-card__file">
            <p className="lm-export-artifact-card__filename">{artifact.fileName}</p>
            {artifact.dirDisplayPath ? (
              <span
                className="lm-export-artifact-card__dir"
                title={artifact.dirDisplayPath}
              >
                <FigmaIcon name="folder" size={13} />
                <span className="lm-export-artifact-card__dir-text">
                  {artifact.dirDisplayPath}
                </span>
              </span>
            ) : null}
          </div>

          {dimensionLabel || sizeLabel ? (
            <div className="lm-export-artifact-card__specs">
              {dimensionLabel ? <span>{dimensionLabel}</span> : null}
              {dimensionLabel && sizeLabel ? <span aria-hidden="true">·</span> : null}
              {sizeLabel ? <span>{sizeLabel}</span> : null}
            </div>
          ) : null}

          <div className="lm-export-artifact-card__actions">
            <DSButton
              size="sm"
              intent="themed"
              mode="secondary"
              icon="image"
              data-testid="ai-export-artifact-open"
              loading={busyAction === 'open'}
              disabled={busyAction !== null}
              onClick={() => void runArtifactAction('open')}
            >
              打开图片
            </DSButton>
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              icon="folder-open"
              data-testid="ai-export-artifact-reveal"
              loading={busyAction === 'reveal'}
              disabled={busyAction !== null}
              onClick={() => void runArtifactAction('reveal')}
            >
              打开所在文件夹
            </DSButton>
          </div>
        </div>
      </div>

      {feedbackMessage ? (
        <div
          className="lm-export-artifact-card__feedback"
          role="status"
          data-testid="ai-export-artifact-feedback"
        >
          <FigmaIcon name="warning" size={14} />
          <span>{feedbackMessage}</span>
        </div>
      ) : null}
    </section>
  );
};
