const ScheduledExportService = require('./scheduled-export.service');

class ScheduledExportSchedulerService {
  static intervalId = null;
  static lastExecutedDate = null;

  /**
   * Bộ lập lịch dự phòng tại Backend cho Flow 12 (Living Documentation Auto-Export)
   * Kiểm tra mỗi 60 giây và kích hoạt lúc 18:00 Asia/Ho_Chi_Minh nếu n8n Schedule Trigger chưa chạy.
   */
  static start() {
    if (this.intervalId) return;

    console.log(
      '⏰ [ScheduledExportScheduler] Bộ lập lịch Flow 12 Living Documentation đã khởi động (mục tiêu: 18:00 Asia/Ho_Chi_Minh).'
    );

    this.intervalId = setInterval(() => {
      this.checkAndExecute().catch((err) => {
        console.warn('[ScheduledExportScheduler] Lỗi trong chu kỳ kiểm tra lịch xuất tài liệu:', err.message);
      });
    }, 60000);

    if (this.intervalId && this.intervalId.unref) {
      this.intervalId.unref();
    }
  }

  static stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      console.log('⏰ [ScheduledExportScheduler] Đã dừng bộ lập lịch Flow 12 Living Documentation.');
    }
  }

  static async checkAndExecute() {
    try {
      const now = new Date();
      const timezone = 'Asia/Ho_Chi_Minh';

      const timeFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const currentTime = timeFormatter.format(now);
      const todayDate = ScheduledExportService.getVietnamDate(now);

      if (this.lastExecutedDate === todayDate) {
        return;
      }

      if (currentTime === '18:00') {
        console.log(
          `⏰ [ScheduledExportScheduler] Đúng 18:00 (${timezone}) ngày ${todayDate}! Kích hoạt Flow 12 Scheduled Export (dự phòng)...`
        );
        this.lastExecutedDate = todayDate;

        await ScheduledExportService.runScheduledExport({
          triggerSource: 'BACKEND_INPROCESS_CRON_1800',
          timezone,
          reportDate: todayDate,
          runId: `flow12-auto-${todayDate}`,
          format: 'pdf',
          forceRefresh: false, // Chống chạy trùng nếu n8n AUX 01 đã chạy trước
          sendEmail: true,
        });
      }
    } catch (error) {
      console.error('[ScheduledExportScheduler] Lỗi khi thực thi lịch xuất tài liệu:', error.message);
    }
  }
}

module.exports = ScheduledExportSchedulerService;
