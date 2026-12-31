import type { InstalledTitle } from '../domain/installed.ts';
import { useServices } from '../services.ts';
import { ConfirmDialog } from './widgets.tsx';
import { t } from '../i18n/index.ts';

/** Confirma y desinstala. El resultado llega como aviso de la consola, porque puede tardar. */
export function UninstallDialog(props: { title: InstalledTitle; onClose: () => void }) {
  const { title, onClose } = props;
  const { uninstall } = useServices();
  return (
    <ConfirmDialog
      title={t`¿Desinstalar ${title.title ?? title.titleId}?`}
      message={
        title.path === null
          ? t`Se quitará de la consola con sus actualizaciones y DLC. Para volver a jugar tendrás que instalarlo otra vez.`
          : t`Se quitará de la consola y se borrará ${title.path}. Para volver a jugar tendrás que descargarlo otra vez.`
      }
      confirmLabel={t`Desinstalar`}
      keepLabel={t`Conservar`}
      onConfirm={() => uninstall(title)}
      onClose={onClose}
    />
  );
}
