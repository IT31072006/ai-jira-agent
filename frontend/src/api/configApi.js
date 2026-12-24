import apiClient from './apiClient';

export const configApi = {
  getConfig: async () => {
    const response = await apiClient.get('/config');
    return response.data;
  },

  updateConfig: async (data) => {
    const response = await apiClient.put('/config', data);
    return response.data;
  },

  deleteConfig: async (type = null) => {
    const url = type ? `/config?type=${type}` : '/config';
    const response = await apiClient.delete(url);
    return response.data;
  },

  testConnection: async (provider = 'JIRA') => {
    const response = await apiClient.post('/config/test-connection', { provider });
    return response.data;
  },

  testNotification: async (channel = null) => {
    const response = await apiClient.post('/config/test-notification', { channel });
    return response.data;
  },

  getNotificationHistory: async (limit = 20) => {
    const response = await apiClient.get(`/config/notifications/history?limit=${limit}`);
    return response.data;
  },

  testStandup: async (channel = null, standupTime = null, standupTimezone = null) => {
    const response = await apiClient.post('/config/test-standup', {
      channel,
      standup_time: standupTime,
      standup_timezone: standupTimezone,
    });
    return response.data;
  },

  getAutomationLogs: async (limit = 10) => {
    const response = await apiClient.get(`/config/automation-logs?limit=${limit}`);
    return response.data;
  },
};

export default configApi;
