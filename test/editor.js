import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import CharacterCount from '@tiptap/extension-character-count';

const createTestEditor = (element, limit = 5000, content = '') =>
  new Editor({
    element,
    extensions: [StarterKit, CharacterCount.configure({ limit })],
    content,
    editorProps: {
      attributes: {
        'data-tiptap-editor': 'true',
        'aria-label': element.getAttribute('aria-label') || 'Terms & Conditions',
      },
    },
  });

const host = document.getElementById('editor');
window.createTestEditor = createTestEditor;
window.editor = createTestEditor(host);
window.counterLimit = 5000;

const updateCounter = () => {
  document.getElementById('counter').textContent = `${window.editor.storage.characterCount.characters()} / ${window.counterLimit}`;
};

window.editor.on('update', updateCounter);
updateCounter();

window.recreateEditor = (limit) => {
  window.editor.destroy();
  window.counterLimit = limit;
  window.editor = createTestEditor(host, limit);
  window.editor.on('update', updateCounter);
  updateCounter();
};
