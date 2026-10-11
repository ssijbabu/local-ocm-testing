// Stand-in for @grafana/ui's single-value Combobox, with the props the filter bars use: a native
// <select> styled like the rest of the filter row. `width` is in Grafana's 8px grid units.
import React from 'react';
import { useTheme2 } from './theme';

export interface ComboboxOption<T extends string | number = string> {
  label: string;
  value: T;
  group?: string;
}

interface CommonProps<T extends string | number> {
  options: Array<ComboboxOption<T>>;
  placeholder?: string;
  width?: number;
}

type ClearableProps<T extends string | number> = CommonProps<T> & {
  isClearable: true;
  value: T | null;
  onChange: (option: ComboboxOption<T> | null) => void;
};
type RequiredProps<T extends string | number> = CommonProps<T> & {
  isClearable?: false;
  value: T;
  onChange: (option: ComboboxOption<T>) => void;
};

const NONE = '\u0000';

// Overloads (not one union-typed signature) so T is inferred from `options` in both forms.
export function Combobox<T extends string | number>(props: ClearableProps<T>): JSX.Element;
export function Combobox<T extends string | number>(props: RequiredProps<T>): JSX.Element;
export function Combobox<T extends string | number>(props: ClearableProps<T> | RequiredProps<T>) {
  const theme = useTheme2();
  const { options, placeholder, width } = props;
  const selected = options.find((o) => o.value === props.value);
  const groups = Array.from(new Set(options.map((o) => o.group).filter((g): g is string => Boolean(g))));

  const onChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const option = options.find((o) => String(o.value) === e.target.value);
    if (props.isClearable) {
      props.onChange(option ?? null);
    } else if (option) {
      props.onChange(option);
    }
  };

  const renderOption = (o: ComboboxOption<T>) => (
    <option key={String(o.value)} value={String(o.value)}>
      {o.label}
    </option>
  );

  return (
    <select
      value={selected ? String(selected.value) : NONE}
      onChange={onChange}
      style={{
        width: width ? width * 8 : undefined,
        height: 30,
        boxSizing: 'border-box',
        padding: '0 8px',
        fontSize: 12,
        fontFamily: 'inherit',
        color: selected ? theme.colors.text.primary : theme.colors.text.secondary,
        background: theme.colors.background.primary,
        border: `1px solid ${theme.colors.border.medium}`,
        borderRadius: theme.shape.radius.sm,
        cursor: 'pointer',
      }}
    >
      {(props.isClearable || !selected) && <option value={NONE}>{placeholder ?? 'Any'}</option>}
      {groups.length === 0
        ? options.map(renderOption)
        : groups.map((g) => (
            <optgroup key={g} label={g}>
              {options.filter((o) => o.group === g).map(renderOption)}
            </optgroup>
          ))}
    </select>
  );
}
