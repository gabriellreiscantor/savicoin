REVOKE EXECUTE ON FUNCTION public.list_my_credentials() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_credentials() TO authenticated;