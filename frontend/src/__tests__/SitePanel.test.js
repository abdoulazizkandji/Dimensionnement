import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import SitePanel from '../components/SitePanel';

test('renders empty state and create button calls createSite', () => {
  const createSite = jest.fn();
  render(<SitePanel sites={[]} createSite={createSite} placeSiteMode={false} setPlaceSiteMode={() => {}} exportSitesJSON={() => {}} importSitesJSON={() => {}} duplicateSite={() => {}} removeSite={() => {}} updateSite={() => {}} updateSiteSector={() => {}} expandSiteToBts={() => {}} primarySiteId={null} setPrimarySiteId={() => {}} />);

  expect(screen.getByText(/Aucun site défini/)).toBeInTheDocument();
  const btn = screen.getByText(/➕ Créer Site/);
  fireEvent.click(btn);
  expect(createSite).toHaveBeenCalled();
});
