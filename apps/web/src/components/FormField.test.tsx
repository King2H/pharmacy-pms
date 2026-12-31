import { render, screen } from '@testing-library/react';
import { FormField } from './FormField.js';
import { SelectField } from './SelectField.js';

describe('form fields (#195)', () => {
  it('names the input by its label and reads out the hint, then the error', () => {
    render(<FormField label="Phone" hint="With the area code." error="Not a phone number." defaultValue="12" />);
    const input = screen.getByLabelText('Phone');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('With the area code. Not a phone number.');
    expect(input).not.toHaveClass('field');
  });

  it('is valid, and describes nothing, with no hint or error', () => {
    render(<FormField label="Name" />);
    const input = screen.getByLabelText('Name');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('gives a file input the file style, with its browser button drawn as a button', () => {
    render(<FormField label="Receipt" type="file" />);
    expect(screen.getByLabelText('Receipt')).toHaveClass('file:border');
  });

  it('does the same for a select', () => {
    render(
      <SelectField label="Kind" error="Choose one.">
        <option value="">-</option>
      </SelectField>,
    );
    const select = screen.getByRole('combobox', { name: 'Kind' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choose one.');
  });
});
