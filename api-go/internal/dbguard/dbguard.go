// Package dbguard keeps the database reachable only through this API.
package dbguard

import (
	"fmt"

	"gorm.io/gorm"
)

// Supabase serves the public schema over its own web API and, by default, gives
// its browser roles (anon, authenticated) full rights on every new table. We
// never use that API, so those roles get nothing: no grants now or on future
// tables, and row security with no policies as a second lock. The owner, which
// is who we connect as, is not affected.
const lockSQL = `
DO $$
DECLARE
	r text;
	t regclass;
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) THEN
		RETURN;
	END IF;
	FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
		EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
		EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
		EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
		EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
	END LOOP;
	FOR t IN
		SELECT c.oid::regclass FROM pg_class c
		WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
			AND NOT c.relrowsecurity AND pg_get_userbyid(c.relowner) = current_user
	LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
	END LOOP;
END $$;`

// LockPublicAccess applies the rules above. Call it before migrating, so a new
// table is never open even for a moment, and again after. It is safe to repeat
// and does nothing on databases without Supabase's roles.
func LockPublicAccess(db *gorm.DB) error {
	if db.Dialector.Name() != "postgres" {
		return nil
	}
	if err := db.Exec(lockSQL).Error; err != nil {
		return fmt.Errorf("lock public database access: %w", err)
	}
	return nil
}
