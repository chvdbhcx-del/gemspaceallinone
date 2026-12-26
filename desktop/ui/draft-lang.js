// The languages of «Черновик»: Russian is the text in the code, English is looked up here. The language is
// the one Gem Space itself takes: that of the browser, which is the system's.
const DRAFT_EN = {
  'Черновик': 'Drafts',
  'Перетащить окно': 'Move the window',
  'Закрыть': 'Close',
  'Закрыть (Esc)': 'Close (Esc)',
  'Темы': 'Topics',
  'Изменение заметки': 'Editing a note',
  'Не изменять': 'Cancel editing',
  'Не изменять (Esc)': 'Cancel editing (Esc)',
  'Прикрепить файл': 'Attach a file',
  'Написать заметку…': 'Write a note…',
  'Текст заметки': 'Note text',
  'Сохранить заметку': 'Save note',
  'Сохранить (Enter)': 'Save (Enter)',
  'Черновик: открыть или закрыть': 'Drafts: open or close',
  'Черновик. Перетащите куда удобно': 'Drafts. Drag it anywhere',
  'Открыть черновик': 'Open drafts',
  'Закрыть черновик': 'Close drafts',
  'Скрыть значок': 'Hide the button',
  'Вернуть: Настройки → Общие': 'Bring it back: Настройки → Общие',
  'Сохранено с аккаунта': 'Saved from the account',
  'чат': 'chat',
  'Аккаунт': 'Account',
  'не выбран': 'none',
  'Аккаунт записи': 'Account of the note',
  'Без аккаунта': 'No account',
  'Найти аккаунт': 'Find an account',
  'Аккаунт записи изменён': 'The note’s account is changed',
  'Аккаунт убран': 'The account is removed',
  'Esc всегда закрывает черновик': 'Esc always closes drafts',
  'Показывать только в Hivo Space': 'Show only in Hivo Space',
  '⚡ Заряды': '⚡ Ready texts',
  '📌 Разное': '📌 Other',
  '💬 Из чатов': '💬 From chats',
  'Название темы': 'Topic name',
  'Новая тема': 'New topic',
  'Правая кнопка: переименовать или удалить': 'Right-click to rename or delete',
  'Переименовать': 'Rename',
  'Удалить тему': 'Delete topic',
  'Тема удалена': 'Topic deleted',
  'Заметка удалена': 'Note deleted',
  'Вернуть': 'Undo',
  'Скопировано': 'Copied',
  'Файл скопирован, вставьте его в чат: Ctrl+V': 'File copied, paste it into the chat with Ctrl+V',
  'Здесь пока пусто': 'Nothing here yet',
  'Напишите заметку или готовый текст. Его можно скопировать или вставить в открытый чат одним нажатием.':
    'Write a note or a ready text. One click copies it or puts it into the open chat.',
  'Копировать файл': 'Copy file',
  'Копировать файлы': 'Copy files',
  'Файлы скопированы, вставьте их в чат: Ctrl+V': 'Files copied, paste them into the chat with Ctrl+V',
  'Фото': 'Photo',
  'фото': 'photos',
  'Выбрать': 'Select',
  'Выбрать все': 'Select all',
  'Выбрано': 'Selected',
  'Отменить выбор': 'Cancel the selection',
  'Отменить выбор (Esc)': 'Cancel the selection (Esc)',
  'В чат': 'To the chat',
  'Аккаунт для выбранных': 'Account for the selected',
  'Аккаунт выбранных записей изменён': 'The account of the selected notes is changed',
  'Заметки удалены': 'Notes deleted',
  'Копировать': 'Copy',
  'Вставить в открытый чат': 'Insert into the open chat',
  'Изменить': 'Edit',
  'Удалить': 'Delete',
  'КБ': 'KB',
  'МБ': 'MB',
  // what the app answers (draft.rs, lib.rs template_insert, shared/chats.js)
  'Не удалось скопировать': 'Could not copy',
  'Не удалось скопировать файл': 'Could not copy the file',
  'Буфер обмена занят другой программой, попробуйте ещё раз': 'Another program is using the clipboard, try again',
  'Hivo Space заблокирован': 'Hivo Space is locked',
  'Закройте открытое окно Hivo Space и нажмите ещё раз': 'Close the open Hivo Space window and click again',
  'Не удалось вставить текст в поле': 'Could not insert the text into the field',
  'Сначала откройте аккаунт': 'Open an account first',
  'Откройте чат, в который вставить шаблон': 'Open the chat to insert the text into',
  'Аккаунт ещё занят предыдущим сообщением': 'The account is still busy with the previous message',
  'Подождите, предыдущий текст ещё вставляется': 'Wait, the previous text is still being inserted',
  'Страница ещё не загрузилась': 'The page has not loaded yet',
  'Страница аккаунта не загрузилась': 'The account’s page did not load',
  'Страница аккаунта не на Gem Space': 'The account’s page is not on Gem Space',
  'Аккаунт не загружен': 'The account is not loaded',
  'Страница не ответила': 'The page did not answer',
  'Не вставлено': 'Not inserted',
  'Файл больше 30 МБ': 'The file is larger than 30 MB',
  'Файл не получен': 'The file did not come',
  'Аккаунт не найден': 'The account is not found',
  'В сообщении нечего сохранить': 'There is nothing to save in the message',
  'У заметки нет файла': 'The note has no file',
  'Все файлы вместе больше 100 МБ': 'The files together are larger than 100 MB',
  'Откройте чат, в который вставить файлы': 'Open the chat to insert the files into',
  'Нельзя писать в этот чат': 'This chat cannot be written to',
  'В Gem Space уже открыто окно. Закройте его и нажмите ещё раз': 'A window is already open in Gem Space. Close it and click again',
  'Gem Space изменился, файлы сейчас не вставить. Скопируйте их и вставьте в чат: Ctrl+V': 'Gem Space has changed, the files cannot be inserted now. Copy them and paste into the chat with Ctrl+V',
  'Файл черновика draft.json повреждён, изменения не сохраняются': 'The file draft.json is damaged, changes are not saved',
};
const DRAFT_EN_PARTS = [
  [/^Файл «(.+)» больше 30 МБ$/, 'The file “$1” is larger than 30 MB'],
  [/^Файл «(.+)» пустой$/, 'The file “$1” is empty'],
  [/^Файл «(.+)» не найден на этом компьютере$/, 'The file “$1” is not on this computer'],
  [/^Не подходит имя файла «(.+)»$/, 'The file name “$1” cannot be used'],
  [/^Не удалось прочитать «(.+?)»: /, 'Could not read “$1”: '],
  [/^Не удалось сохранить «(.+?)»: /, 'Could not save “$1”: '],
  [/^Не удалось скопировать «(.+?)»: /, 'Could not copy “$1”: '],
  [/^Не удалось сохранить черновик: (.+)\. Проверьте место на диске\.$/, 'Could not save the drafts: $1. Check the free disk space.'],
];
const DRAFT_LANG = /^(ru|uk|be|kk)\b/i.test(navigator.language) ? 'ru' : 'en';

function t(text) {
  if (DRAFT_LANG === 'ru') return text;
  if (Object.hasOwn(DRAFT_EN, text)) return DRAFT_EN[text];
  const part = DRAFT_EN_PARTS.find(([re]) => re.test(text));
  return part ? text.replace(part[0], part[1]) : text;
}

// the texts of the page itself
document.documentElement.lang = DRAFT_LANG;
document.title = t(document.title);
for (const el of document.body.querySelectorAll('*')) {
  for (const a of ['title', 'aria-label', 'placeholder']) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
  if (!el.children.length && el.textContent.trim() && el.tagName !== 'SCRIPT') el.textContent = t(el.textContent);
}
