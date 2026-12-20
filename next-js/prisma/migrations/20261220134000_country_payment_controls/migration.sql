-- NULL preserves Uganda's existing mobile routes. An explicit empty list pauses new payments.
ALTER TABLE SubscriptionSettings ADD COLUMN paymentRoutes JSON NULL;
