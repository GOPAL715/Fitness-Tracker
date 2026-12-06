-- Subscription state mirrored from Stripe (the billing provider of record is
-- Stripe; these columns are the app's read model for "is this user Pro").
ALTER TABLE app_users ADD COLUMN plan varchar(16) NOT NULL DEFAULT 'free';
ALTER TABLE app_users ADD COLUMN subscription_status varchar(32) NOT NULL DEFAULT 'none';
ALTER TABLE app_users ADD COLUMN stripe_customer_id varchar(64);
ALTER TABLE app_users ADD COLUMN subscription_current_period_end timestamptz;

CREATE UNIQUE INDEX uq_app_users_stripe_customer
    ON app_users (stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
