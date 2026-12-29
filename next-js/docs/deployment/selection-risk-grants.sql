-- Apply after the additive selection risk migration on the production VPS.
GRANT SELECT ON ghprod_prod.RiskPolicyRevision TO 'ghprod_live'@'localhost';
GRANT SELECT ON ghprod_prod.RiskPolicyRevision TO 'ghprod_slips_hourly'@'localhost';
GRANT INSERT ON ghprod_prod.SelectionRiskAudit TO 'ghprod_live'@'localhost';
GRANT INSERT ON ghprod_prod.SelectionRiskAudit TO 'ghprod_slips_hourly'@'localhost';
