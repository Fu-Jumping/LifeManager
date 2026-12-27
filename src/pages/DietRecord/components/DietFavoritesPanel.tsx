import React from 'react';
import { Popover } from 'antd';
import { paperFloatingPanelClassNames } from '../../../components/paper';
import { useDietFavorites } from './useDietFavorites';
import { DietFavoriteBandRows, DietFavStarGlyph, FavoritePopoverContent } from './DietFavoriteViews';
import { useHealthToast } from '../../HealthRecord/components/HealthToastContext';

/* 常吃快记带（原型 .diet-lower-band > .diet-fav-strip，14676-14752 + 32226-32252）。
   「管理」按钮打开与录入条同内容的常吃管理浮层（决策 H-8：重命名 hover 显现；
   决策 H-6：移除带二次确认）。 */

interface DietFavoritesPanelProps {
  date: string;
  activeFavoriteId?: string | null;
  onApplyFavorite: (favorite: import('../../../types').DietFavorite) => void;
}

const DietFavoritesPanel: React.FC<DietFavoritesPanelProps> = ({
  date,
  onApplyFavorite,
}) => {
  const { showToast } = useHealthToast();
  const api = useDietFavorites({
    quickLogDate: date,
    onApplyFavorite,
    showToast,
  });
  const [manageOpen, setManageOpen] = React.useState(false);

  return (
    <section className="diet-fav-strip" aria-label="常吃快记" data-testid="diet-favorites-panel">
      <header className="section-head">
        <div className="section-head__title">
          <span className="composer-emoji" aria-hidden="true">
            <DietFavStarGlyph />
          </span>
          <h3>常吃快记</h3>
        </div>
        <Popover
          open={manageOpen}
          onOpenChange={(open) => {
            setManageOpen(open);
            if (!open) {
              api.cancelRename();
            }
          }}
          trigger="click"
          placement="bottomRight"
          rootClassName={paperFloatingPanelClassNames.dropdown}
          content={(
            <FavoritePopoverContent
              api={api}
              onAfterAction={() => setManageOpen(false)}
              onClose={() => {
                setManageOpen(false);
                api.cancelRename();
              }}
            />
          )}
        >
          <button
            type="button"
            className="health-btn health-btn--quiet health-btn--xs"
            data-testid="fav-inline-manage"
            aria-haspopup="dialog"
            aria-expanded={manageOpen}
          >
            管理
          </button>
        </Popover>
      </header>
      <DietFavoriteBandRows api={api} />
    </section>
  );
};

export default DietFavoritesPanel;
