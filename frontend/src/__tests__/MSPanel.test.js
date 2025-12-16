import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MSPanel from '../components/MSPanel';

test('MSPanel renders and place MS button calls handler', () => {
  const handlePlaceMsFromInputs = jest.fn();
  const computeMsLinkBudget = jest.fn();
  render(<MSPanel ms={null} handlePlaceMsFromInputs={handlePlaceMsFromInputs} placeMsMode={false} setPlaceMsMode={() => {}} clearMs={() => {}} computeMsLinkBudget={computeMsLinkBudget} />);

  const placeBtn = screen.getByText(/📍 Placer MS/);
  fireEvent.click(placeBtn);
  expect(handlePlaceMsFromInputs).toHaveBeenCalled();

  const linkBtn = screen.getByText(/🔎 Calculer Link MS/);
  fireEvent.click(linkBtn);
  expect(computeMsLinkBudget).toHaveBeenCalled();
});
