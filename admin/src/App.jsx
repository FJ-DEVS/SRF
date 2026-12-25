import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import RollerLayout from './components/RollerLayout';
import AccountsLayout from './components/AccountsLayout';
import CrmLayout from './components/CrmLayout';
import InvestorLayout from './components/InvestorLayout';
import BranchManagerLayout from './components/BranchManagerLayout';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Salesmen from './pages/Salesmen';
import Customers from './pages/Customers';
import Vendors from './pages/Vendors';
import Items from './pages/Items';
import Reorder from './pages/Reorder';
import ReorderLevels from './pages/ReorderLevels';
import Cargo from './pages/Cargo';
import Orders from './pages/Orders';
import FailedOrders from './pages/FailedOrders';
import Schemas from './pages/Schemas';
import SchemaLeaderboard from './pages/SchemaLeaderboard';
import Database from './pages/Database';
import Settings from './pages/Settings';
import Outstandings from './pages/Outstandings';
import TallySync from './pages/TallySync';
import Raks from './pages/Raks';
import Rollers from './pages/Rollers';
import AccountsUsers from './pages/AccountsUsers';
import CrmUsers from './pages/CrmUsers';
import Viewers from './pages/Viewers';
import Investors from './pages/Investors';
import BranchManagers from './pages/BranchManagers';
import ClosingStock from './pages/ClosingStock';
import SalesTargets from './pages/SalesTargets';
import NonMovingStock from './pages/NonMovingStock';
import Offers from './pages/Offers';
import ShadeCards from './pages/ShadeCards';
import InvestorLogin from './pages/investor/InvestorLogin';
import BranchManagerLogin from './pages/investor/BranchManagerLogin';
import BranchFolders from './pages/investor/BranchFolders';
import BranchNewCounters from './pages/investor/BranchNewCounters';
import InvestorOverview from './pages/investor/InvestorOverview';
import { AdminConsolidation, InvestorConsolidation, BranchConsolidation } from './pages/investor/ConsolidationPages';
import {
  InvestorCategories,
  InvestorCategoryView,
  InvestorSalesmen,
  InvestorSalesmanView,
  InvestorCustomers,
  InvestorCustomerView
} from './pages/investor/SalesPages';
import RollerLogin from './pages/roller/RollerLogin';
import RollerOrders from './pages/roller/RollerOrders';
import RollerPlacements from './pages/roller/RollerPlacements';
import RollerShadeCards from './pages/roller/RollerShadeCards';
import AccountsLogin from './pages/accounts/AccountsLogin';
import AccountsDashboard from './pages/accounts/AccountsDashboard';
import AccountsOrders from './pages/accounts/AccountsOrders';
import AccountsItems from './pages/accounts/AccountsItems';
import AccountsShadeCards from './pages/accounts/AccountsShadeCards';
import CrmLogin from './pages/crm/CrmLogin';
import CrmCustomers from './pages/crm/CrmCustomers';
import CrmOrders from './pages/crm/CrmOrders';

const Spinner = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
  </div>
);

// Where a signed-in account belongs when it lands somewhere it shouldn't
const HOME_PATHS = {
  roller: '/roller/orders',
  accounts: '/accounts/dashboard',
  crm: '/crm/customers',
  investor: '/investor/dashboard',
  branch_manager: '/branch-manager/categories'
};
const homeFor = (user) => HOME_PATHS[user?.role] || '/dashboard';

const AdminRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" />;
  if (user.role !== 'admin') return <Navigate to={homeFor(user)} />;

  return children;
};

const RollerRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/roller/login" />;
  if (user.role !== 'roller') return <Navigate to={homeFor(user)} />;

  return children;
};

const AccountsRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/accounts/login" />;
  if (user.role !== 'accounts') return <Navigate to={homeFor(user)} />;

  return children;
};

const CrmRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/crm/login" />;
  if (user.role !== 'crm') return <Navigate to={homeFor(user)} />;

  return children;
};

const InvestorRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/investor/login" />;
  if (user.role !== 'investor') return <Navigate to={homeFor(user)} />;

  return children;
};

const BranchManagerRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/branch-manager/login" />;
  if (user.role !== 'branch_manager') return <Navigate to={homeFor(user)} />;

  return children;
};

const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;

  return !user ? children : <Navigate to={homeFor(user)} />;
};

const adminPages = [
  { path: '/dashboard', element: <Dashboard /> },
  { path: '/salesmen', element: <Salesmen /> },
  { path: '/rollers', element: <Rollers /> },
  { path: '/accounts-users', element: <AccountsUsers /> },
  { path: '/crm-users', element: <CrmUsers /> },
  { path: '/viewers', element: <Viewers /> },
  { path: '/investors', element: <Investors /> },
  { path: '/branch-managers', element: <BranchManagers /> },
  { path: '/closing-stock', element: <ClosingStock /> },
  { path: '/sales-targets', element: <SalesTargets /> },
  { path: '/non-moving', element: <NonMovingStock /> },
  { path: '/offers', element: <Offers /> },
  { path: '/customers', element: <Customers /> },
  { path: '/vendors', element: <Vendors /> },
  { path: '/items', element: <Items /> },
  { path: '/reorder', element: <Reorder /> },
  { path: '/reorder-levels', element: <ReorderLevels /> },
  { path: '/raks', element: <Raks /> },
  { path: '/cargo', element: <Cargo /> },
  { path: '/orders', element: <Orders /> },
  { path: '/failed-orders', element: <FailedOrders /> },
  { path: '/shade-cards', element: <ShadeCards /> },
  { path: '/consolidation', element: <AdminConsolidation /> },
  { path: '/schemas', element: <Schemas /> },
  { path: '/schema-leaderboard', element: <SchemaLeaderboard /> },
  { path: '/outstandings', element: <Outstandings /> },
  { path: '/tally-sync', element: <TallySync /> },
  { path: '/database', element: <Database /> },
  { path: '/settings', element: <Settings /> }
];

const rollerPages = [
  { path: '/roller/orders', element: <RollerOrders /> },
  { path: '/roller/placements', element: <RollerPlacements /> },
  { path: '/roller/shade-cards', element: <RollerShadeCards /> }
];

const accountsPages = [
  { path: '/accounts/dashboard', element: <AccountsDashboard /> },
  { path: '/accounts/orders', element: <AccountsOrders /> },
  { path: '/accounts/items', element: <AccountsItems /> },
  { path: '/accounts/shade-cards', element: <AccountsShadeCards /> }
];

const crmPages = [
  { path: '/crm/customers', element: <CrmCustomers /> },
  { path: '/crm/orders', element: <CrmOrders /> }
];

// Read-only reports. Consolidation and the leaderboard are the admin's own
// pages, which hide their admin-only controls for an investor.
const investorPages = [
  { path: '/investor/dashboard', element: <InvestorOverview /> },
  { path: '/investor/categories', element: <InvestorCategories /> },
  { path: '/investor/categories/view', element: <InvestorCategoryView /> },
  { path: '/investor/salesmen', element: <InvestorSalesmen /> },
  { path: '/investor/salesmen/view', element: <InvestorSalesmanView /> },
  { path: '/investor/customers', element: <InvestorCustomers /> },
  { path: '/investor/customers/view', element: <InvestorCustomerView /> },
  { path: '/investor/consolidation', element: <InvestorConsolidation /> },
  { path: '/investor/leaderboard', element: <SchemaLeaderboard /> },
  { path: '/investor/non-moving', element: <NonMovingStock /> }
];

// The investor's sales reports without the overview and the full consolidation
// report (theirs is customer-wise only), plus the admin's closing stock page
// to view and compare
const branchManagerPages = [
  { path: '/branch-manager/categories', element: <InvestorCategories /> },
  { path: '/branch-manager/categories/view', element: <InvestorCategoryView /> },
  { path: '/branch-manager/salesmen', element: <InvestorSalesmen /> },
  { path: '/branch-manager/salesmen/view', element: <InvestorSalesmanView /> },
  { path: '/branch-manager/customers', element: <InvestorCustomers /> },
  { path: '/branch-manager/customers/view', element: <InvestorCustomerView /> },
  { path: '/branch-manager/consolidation', element: <BranchConsolidation /> },
  { path: '/branch-manager/closing-stock', element: <ClosingStock /> },
  { path: '/branch-manager/folders', element: <BranchFolders /> },
  { path: '/branch-manager/new-counters', element: <BranchNewCounters /> },
  { path: '/branch-manager/leaderboard', element: <SchemaLeaderboard /> },
  { path: '/branch-manager/non-moving', element: <NonMovingStock /> }
];

function App() {
  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route
            path="/"
            element={
              <PublicRoute>
                <Landing />
              </PublicRoute>
            }
          />

          <Route
            path="/login"
            element={
              <PublicRoute>
                <Login />
              </PublicRoute>
            }
          />

          <Route
            path="/roller/login"
            element={
              <PublicRoute>
                <RollerLogin />
              </PublicRoute>
            }
          />

          <Route
            path="/accounts/login"
            element={
              <PublicRoute>
                <AccountsLogin />
              </PublicRoute>
            }
          />

          <Route
            path="/crm/login"
            element={
              <PublicRoute>
                <CrmLogin />
              </PublicRoute>
            }
          />

          <Route
            path="/investor/login"
            element={
              <PublicRoute>
                <InvestorLogin />
              </PublicRoute>
            }
          />

          <Route
            path="/branch-manager/login"
            element={
              <PublicRoute>
                <BranchManagerLogin />
              </PublicRoute>
            }
          />

          {adminPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <AdminRoute>
                  <Layout>{page.element}</Layout>
                </AdminRoute>
              }
            />
          ))}

          {rollerPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <RollerRoute>
                  <RollerLayout>{page.element}</RollerLayout>
                </RollerRoute>
              }
            />
          ))}

          {accountsPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <AccountsRoute>
                  <AccountsLayout>{page.element}</AccountsLayout>
                </AccountsRoute>
              }
            />
          ))}

          {crmPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <CrmRoute>
                  <CrmLayout>{page.element}</CrmLayout>
                </CrmRoute>
              }
            />
          ))}

          {investorPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <InvestorRoute>
                  <InvestorLayout>{page.element}</InvestorLayout>
                </InvestorRoute>
              }
            />
          ))}

          {branchManagerPages.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <BranchManagerRoute>
                  <BranchManagerLayout>{page.element}</BranchManagerLayout>
                </BranchManagerRoute>
              }
            />
          ))}

          <Route path="/roller" element={<Navigate to="/roller/orders" />} />
          <Route path="/accounts" element={<Navigate to="/accounts/dashboard" />} />
          <Route path="/crm" element={<Navigate to="/crm/customers" />} />
          <Route path="/investor" element={<Navigate to="/investor/dashboard" />} />
          <Route path="/branch-manager" element={<Navigate to="/branch-manager/categories" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
