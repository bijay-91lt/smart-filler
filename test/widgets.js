import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';

const toOptions = (names) => names.map((name) => ({ value: name, label: name }));
const states = toOptions(['NCR', 'Haryana', 'Rajasthan']);
const subjects = toOptions(['Maths', 'Physics', 'English']);

window.picked = {};
window.picks = {};
const record = (name, value) => {
  window.picked[name] = value;
  window.picks[name] = (window.picks[name] || 0) + 1;
};

const Field = ({ label, id, children }) => h('div', { className: 'field' }, h('label', { htmlFor: id }, label), children);

const Choice = ({ name, label, initial = null, typed = false, ...rest }) => {
  const [value, setValue] = useState(initial);
  const [text, setText] = useState('');
  const change = (next) => {
    setValue(next);
    record(name, next);
  };
  const source = rest.options;
  return h(
    Field,
    { label, id: name },
    h(Select, {
      ...rest,
      inputId: name,
      value,
      onChange: change,
      inputValue: text,
      onInputChange: setText,
      options: typed && !text ? [] : source,
    }),
  );
};

const DateField = ({ name, label, initial, ...rest }) => {
  const [value, setValue] = useState(initial);
  const change = (next) => {
    setValue(next);
    record(name, next);
  };
  return h(Field, { label, id: name }, h(DatePicker, { ...rest, id: name, selected: value, onChange: change }));
};

const now = new Date();
createRoot(document.getElementById('root')).render(
  h(
    'form',
    null,
    h(Choice, { name: 'subjects', label: 'Subjects', isMulti: true, typed: true, options: subjects }),
    h(Choice, { name: 'state', label: 'State', options: states }),
    h(Choice, { name: 'chosen', label: 'Chosen', options: states, initial: states[1] }),
    h(Choice, { name: 'chosen-many', label: 'Chosen many', isMulti: true, options: subjects, initial: [subjects[2]] }),
    h(DateField, { name: 'start', label: 'Select date', initial: now }),
    h(DateField, { name: 'birth', label: 'Date of birth', initial: now, dateFormat: 'dd MMM yyyy' }),
    h(DateField, { name: 'moment', label: 'Date and time', initial: now, showTimeSelect: true, dateFormat: 'MMMM d, yyyy h:mm aa' }),
    h(DateField, { name: 'readonly', label: 'Visit date', initial: now, customInput: h('input', { readOnly: true }) }),
    h(DateField, { name: 'kept', label: 'Kept date', initial: new Date(2020, 4, 17) }),
  ),
);
