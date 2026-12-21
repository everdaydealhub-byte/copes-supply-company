-- Daily UTC 09:00 (03:00 CST / 04:00 CDT). Existing jobs untouched.
select cron.schedule('cope-customer-support-attachment-cleanup','0 9 * * *','select store_internal.expire_customer_support_attachments();');
