import React from 'react';
import { Layers, Users, UserCircle, BarChart3, Boxes, FolderOpen, Store, Trophy, Hourglass } from 'lucide-react';
import InvestorLayout from './InvestorLayout';
import { LiveReports } from '../utils/live';

const menuItems = [
  { path: '/branch-manager/categories', icon: Layers, label: 'Categories' },
  { path: '/branch-manager/salesmen', icon: Users, label: 'Salesmen' },
  { path: '/branch-manager/customers', icon: UserCircle, label: 'Customers' },
  { path: '/branch-manager/closing-stock', icon: Boxes, label: 'Closing Stock' },
  { path: '/branch-manager/consolidation', icon: BarChart3, label: 'Consolidation' },
  { path: '/branch-manager/folders', icon: FolderOpen, label: 'Folders' },
  { path: '/branch-manager/new-counters', icon: Store, label: 'New Counters' },
  { path: '/branch-manager/leaderboard', icon: Trophy, label: 'Leaderboard' },
  { path: '/branch-manager/non-moving', icon: Hourglass, label: 'Non-moving Stock' }
];

// The branch manager dashboard — the investor's shell with its own menu, and
// reports that refresh themselves as orders and stock change
const BranchManagerLayout = ({ children }) => (
  <InvestorLayout menuItems={menuItems} roleName="Branch Manager" loginPath="/branch-manager/login">
    <LiveReports>{children}</LiveReports>
  </InvestorLayout>
);

export default BranchManagerLayout;
