import { NotebookText, Blocks, FileText } from 'lucide-react';
import { useOpenWith } from '../../extensions/openWith';
import { isImageFile } from '../../types';
import Modal from '../ui/Modal';

const row = 'flex w-full items-center gap-3 rounded px-3 py-2 text-left text-sm hover:bg-forge-wash/5 focus-visible:bg-forge-wash/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-forge-gold';

export default function OpenWithDialog() {
  const prompt = useOpenWith(state => state.prompt);
  if (!prompt) return null;
  const { file, editors, choose } = prompt;
  const name = file.split(/[\\/]/).pop();
  return (
    <Modal title="Abrir con" onClose={() => choose('cancel')} widthClass="w-[460px]">
      <p className="mb-2 truncate font-mono text-xs text-forge-text-dim" title={file}>{name}</p>
      <div className="flex flex-col gap-1">
        <button type="button" className={row} onClick={() => choose('builtin')}>
          <FileText size={16} className="text-forge-gold" />
          {isImageFile(file) ? 'Visor de imágenes' : 'Editor de texto'}
        </button>
        {editors.map(editor => (
          <button type="button" className={row} key={[editor.notebook, editor.owner, editor.viewType].join('/')} onClick={() => choose(editor)}>
            {editor.notebook ? <NotebookText size={16} className="shrink-0 text-forge-gold" /> :
              <Blocks size={16} className="shrink-0 text-forge-accent" />}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate">{editor.displayName}</span>
              <span className="truncate text-xs text-forge-text-dim">{editor.owner}</span>
            </span>
            {editor.priority === 'default' && <span className="shrink-0 text-[11px] text-forge-gold">Predeterminado</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}
