-- V29: Coach proposal lifecycle on assistant messages.
--
-- An assistant turn may carry a proposed workout plan (inside its insight payload).
-- proposal_status tracks the preview -> confirm/dismiss flow: 'pending' when the
-- proposal was stored, 'applied' once confirming created a workout template
-- (proposal_result holds that template's id), 'dismissed' when the user declined.
-- Null means the message has no proposal. Nothing is ever applied without an
-- explicit confirm call from the owner.

ALTER TABLE coach_messages ADD COLUMN proposal_status varchar(20)
    CHECK (proposal_status IN ('pending', 'applied', 'dismissed'));
ALTER TABLE coach_messages ADD COLUMN proposal_result text;
