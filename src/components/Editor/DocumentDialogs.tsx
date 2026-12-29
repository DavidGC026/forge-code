import { customResource } from '../../../electron/extensions/domain/virtual-documents';
import { useEffect } from 'react';
import { AlertCircle, FileWarning, Save, X } from 'lucide-react';
import { useStore } from '../../store';
import Modal from '../ui/Modal';

export default function DocumentDialogs() {
  const prompt = useStore(s => s.savePrompt);
  const error = useStore(s => s.saveError);
  const dismiss = useStore(s => s.dismissSaveError);

  useEffect(() => {
    let approved = false;
    const onClose = (event: BeforeUnloadEvent) => {
      const state = useStore.getState();
      if (approved || !state.openTabs.some(t => t.isUnsaved)) return;
      event.preventDefault();
      event.returnValue = false;
      if (state.savePrompt) return;
      void state.canClose().then(ok => {
        if (!ok) return;
        approved = true;
        window.electronAPI.close();
        // A cancelled native close must never authorize a later request.
        window.setTimeout(() => { approved = false; }, 1000);
      });
    };
    window.addEventListener('beforeunload', onClose);
    return () => window.removeEventListener('beforeunload', onClose);
  }, []);

  if (!prompt) return error ? (
    <div role="alert" className="fixed bottom-9 right-3 z-50 flex max-w-[min(420px,90vw)] items-start gap-3 rounded border border-forge-accent/60 bg-forge-sidebar p-3 shadow-lg">
      <AlertCircle size={16} className="shrink-0 text-forge-accent" />
      <span className="break-words min-w-0">{error}</span>
      <button onClick={dismiss} aria-label="Cerrar aviso"><X size={15} /></button>
    </div>
  ) : null;

  const { files, respond, missing } = prompt;
  const conflict = prompt.kind === 'conflict';
  const plural = files.length > 1;
  const provider = conflict && customResource(files[0] ?? '');
  const source = provider ? 'del proveedor' : 'del disco';
  const changes = provider ? 'El archivo virtual cambió' : 'El archivo cambió en disco';
  return (
    <Modal
      title={conflict ? (missing ? 'Se eliminó el archivo' : changes) : 'Cambios sin guardar'}
      icon={conflict ? <FileWarning size={17} className="text-forge-gold" /> : <Save size={16} className="text-forge-gold" />}
      onClose={() => respond('cancel')}
      footer={<>
        {conflict ? (!missing && <button className="mr-auto text-forge-text hover:underline" onClick={() => respond('reload')}>Usar versión {source}</button>) :
          <button className="mr-auto text-forge-text hover:underline" onClick={() => respond('discard')}>No guardar</button>}
        <button autoFocus className="forge-secondary-button" onClick={() => respond('cancel')}>Cancelar</button>
        <button className="forge-primary-button" onClick={() => respond(conflict ? 'overwrite' : 'save')}>
          {conflict ? (missing ? 'Volver a crear' : 'Sobrescribir') : (plural ? 'Guardar todo' : 'Guardar')}
        </button>
      </>}
    >
      <p>{conflict
        ? (missing ? 'El archivo ya no existe en su ubicación original.' : 'Sobrescribir reemplaza los cambios externos. Usar la versión ' + source + ' descarta tu edición.')
        : (plural ? '¿Quieres guardar estos archivos antes de cerrar?' : '¿Quieres guardar los cambios antes de cerrar?')}</p>
      <ul className="max-h-[36vh] overflow-auto space-y-1 border-l-2 border-forge-accent pl-3 font-mono text-xs text-forge-text-dim">
        {files.map(file => <li key={file} className="break-all">{file.startsWith('forge-draft:/') ? 'Copia en memoria · ' + decodeURIComponent(file.split('/').pop()!) : file}</li>)}
      </ul>
    </Modal>
  );
}
