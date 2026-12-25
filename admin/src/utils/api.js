import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

// Where each staff role signs in; anything else is the admin console
const LOGIN_PATHS = {
  roller: '/roller/login',
  accounts: '/accounts/login',
  crm: '/crm/login',
  investor: '/investor/login',
  branch_manager: '/branch-manager/login'
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Handle response errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const isLoginRequest = error.config?.url?.includes('/login');

    // A 401 on a normal request means the session is gone — including the case
    // where the admin just deleted the account behind it. Send the user back to
    // the login screen that matches their role.
    if (error.response?.status === 401 && !isLoginRequest) {
      let role;
      try {
        role = JSON.parse(localStorage.getItem('user') || 'null')?.role;
      } catch {
        role = undefined;
      }

      localStorage.removeItem('token');
      localStorage.removeItem('user');

      const target = LOGIN_PATHS[role] || '/login';
      if (window.location.pathname !== target) {
        window.location.href = target;
      }
    }
    return Promise.reject(error);
  }
);

// Walk every page of a paginated list endpoint. A single big `limit` silently
// drops records once the collection outgrows it.
export const fetchAll = async (url, params = {}, pageSize = 1000) => {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await api.get(url, { params: { ...params, page, limit: pageSize } });
    const data = res.data?.data || [];
    all.push(...data);
    const pages = res.data?.pagination?.pages ?? 1;
    if (page >= pages || data.length === 0) return all;
  }
};

export default api;

