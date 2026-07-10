CREATE OR REPLACE FUNCTION public.delete_my_credential(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_deleted int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'nao autenticado' USING ERRCODE='42501';
  END IF;
  UPDATE public.portfolios SET credential_id = NULL WHERE credential_id = p_id AND user_id = auth.uid();
  DELETE FROM public.exchange_credentials WHERE id = p_id AND user_id = auth.uid();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted > 0;
END $$;

GRANT EXECUTE ON FUNCTION public.delete_my_credential(uuid) TO authenticated;