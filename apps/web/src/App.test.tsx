import { render, screen } from '@testing-library/react';
import { App } from './App.js';

describe('App', () => {
  it('renders the product name and the API base path from the shared package', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Pharmacy PMS' })).toBeInTheDocument();
    expect(screen.getByText('/api/v1')).toBeInTheDocument();
  });
});
