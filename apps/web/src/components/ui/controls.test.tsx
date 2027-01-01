import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Checkbox, Field, Input, Radio, Select, Textarea } from './index.js';

describe('form controls', () => {
  it('pass their attributes through to the native element, including the label link and the error state', async () => {
    render(
      <>
        <label htmlFor="qty">Quantity</label>
        <Input id="qty" inputMode="numeric" aria-invalid aria-describedby="qty-error" />
        <p id="qty-error">Enter a whole number</p>
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Quantity' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a whole number');
    await userEvent.type(input, '12');
    expect(input).toHaveValue('12');
  });

  it('give the select its options', async () => {
    render(
      <>
        <label htmlFor="sort">Sort by</label>
        <Select id="sort" defaultValue="name">
          <option value="name">Name</option>
          <option value="margin">Margin</option>
        </Select>
      </>,
    );
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'margin');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('margin');
  });

  it('give the text area its value', async () => {
    render(
      <>
        <label htmlFor="note">Note</label>
        <Textarea id="note" />
      </>,
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Fridge 2');
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Fridge 2');
  });

  it('let the checkbox be ticked by its label, with the keyboard too', async () => {
    render(<Checkbox label="Include zero stock" />);
    const box = screen.getByRole('checkbox', { name: 'Include zero stock' });
    await userEvent.click(screen.getByText('Include zero stock'));
    expect(box).toBeChecked();
    box.focus();
    await userEvent.keyboard(' ');
    expect(box).not.toBeChecked();
  });

  it('let one radio of a group be chosen by its label, with the arrow keys too', async () => {
    render(
      <fieldset>
        <legend>Allocation</legend>
        <Radio name="allocation" label="Oldest first" defaultChecked />
        <Radio name="allocation" label="Choose sales" />
      </fieldset>,
    );
    const oldest = screen.getByRole('radio', { name: 'Oldest first' });
    const choose = screen.getByRole('radio', { name: 'Choose sales' });
    await userEvent.click(screen.getByText('Choose sales'));
    expect(choose).toBeChecked();
    expect(oldest).not.toBeChecked();
    await userEvent.keyboard('{ArrowUp}');
    expect(oldest).toBeChecked();
  });

  it('put a label above its control, naming it', async () => {
    render(
      <Field label="Sort by">
        <Select defaultValue="a">
          <option value="a">Lowest gross profit</option>
        </Select>
      </Field>,
    );
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('a');
  });
});
