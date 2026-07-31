export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      coin_sets: {
        Row: {
          descricao: string | null
          key: string
          label: string
          symbols: string[]
        }
        Insert: {
          descricao?: string | null
          key: string
          label: string
          symbols: string[]
        }
        Update: {
          descricao?: string | null
          key?: string
          label?: string
          symbols?: string[]
        }
        Relationships: []
      }
      config_estrategias: {
        Row: {
          camadas: number
          desvio_atr_mult: number | null
          desvio_pct: number
          entrada_rsi: boolean
          estrategia: string
          label: string
          lados: string
          mult_desvio: number
          mult_volume: number
          rsi_long_max: number | null
          rsi_short_min: number | null
          sl_zona_pct: number | null
          tp_pct: number
          trailing_dev_atr_mult: number | null
          trailing_dev_pct: number | null
          trailing_tp: boolean
          universo_permitido: string[] | null
        }
        Insert: {
          camadas: number
          desvio_atr_mult?: number | null
          desvio_pct: number
          entrada_rsi?: boolean
          estrategia: string
          label: string
          lados: string
          mult_desvio: number
          mult_volume: number
          rsi_long_max?: number | null
          rsi_short_min?: number | null
          sl_zona_pct?: number | null
          tp_pct: number
          trailing_dev_atr_mult?: number | null
          trailing_dev_pct?: number | null
          trailing_tp?: boolean
          universo_permitido?: string[] | null
        }
        Update: {
          camadas?: number
          desvio_atr_mult?: number | null
          desvio_pct?: number
          entrada_rsi?: boolean
          estrategia?: string
          label?: string
          lados?: string
          mult_desvio?: number
          mult_volume?: number
          rsi_long_max?: number | null
          rsi_short_min?: number | null
          sl_zona_pct?: number | null
          tp_pct?: number
          trailing_dev_atr_mult?: number | null
          trailing_dev_pct?: number | null
          trailing_tp?: boolean
          universo_permitido?: string[] | null
        }
        Relationships: []
      }
      config_modos: {
        Row: {
          apenas_short: boolean
          base_pct: number
          desvio_pct: number
          max_so: number
          modo: string
          mult_desvio: number
          mult_volume: number
          permitir_short: boolean
          tp_pct: number
        }
        Insert: {
          apenas_short?: boolean
          base_pct: number
          desvio_pct: number
          max_so: number
          modo: string
          mult_desvio: number
          mult_volume: number
          permitir_short?: boolean
          tp_pct: number
        }
        Update: {
          apenas_short?: boolean
          base_pct?: number
          desvio_pct?: number
          max_so?: number
          modo?: string
          mult_desvio?: number
          mult_volume?: number
          permitir_short?: boolean
          tp_pct?: number
        }
        Relationships: []
      }
      eventos_log: {
        Row: {
          created_at: string
          id: string
          mensagem: string
          nivel: string
          portfolio_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          mensagem: string
          nivel: string
          portfolio_id: string
        }
        Update: {
          created_at?: string
          id?: string
          mensagem?: string
          nivel?: string
          portfolio_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "eventos_log_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_credentials: {
        Row: {
          api_key: string
          api_key_version: number
          api_passphrase: string | null
          api_secret: string | null
          created_at: string
          env: string
          exchange: string
          id: string
          label: string
          user_id: string
          wallet_address: string | null
        }
        Insert: {
          api_key: string
          api_key_version?: number
          api_passphrase?: string | null
          api_secret?: string | null
          created_at?: string
          env?: string
          exchange?: string
          id?: string
          label: string
          user_id: string
          wallet_address?: string | null
        }
        Update: {
          api_key?: string
          api_key_version?: number
          api_passphrase?: string | null
          api_secret?: string | null
          created_at?: string
          env?: string
          exchange?: string
          id?: string
          label?: string
          user_id?: string
          wallet_address?: string | null
        }
        Relationships: []
      }
      instrumentos: {
        Row: {
          ativo: boolean
          created_at: string
          horario_abertura: string | null
          horario_fechamento: string | null
          id: string
          lote_incremento: number
          margem_por_lote_estimada: number | null
          mercado: string
          moeda: string
          nome: string
          symbol: string
          tamanho_min_lote: number
          tick_size: number
          timezone: string
          valor_por_ponto: number
        }
        Insert: {
          ativo?: boolean
          created_at?: string
          horario_abertura?: string | null
          horario_fechamento?: string | null
          id?: string
          lote_incremento?: number
          margem_por_lote_estimada?: number | null
          mercado: string
          moeda?: string
          nome: string
          symbol: string
          tamanho_min_lote?: number
          tick_size: number
          timezone?: string
          valor_por_ponto?: number
        }
        Update: {
          ativo?: boolean
          created_at?: string
          horario_abertura?: string | null
          horario_fechamento?: string | null
          id?: string
          lote_incremento?: number
          margem_por_lote_estimada?: number | null
          mercado?: string
          moeda?: string
          nome?: string
          symbol?: string
          tamanho_min_lote?: number
          tick_size?: number
          timezone?: string
          valor_por_ponto?: number
        }
        Relationships: []
      }
      internal_config: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      moedas_config: {
        Row: {
          alavancagem: number
          created_at: string
          dobrar_long: boolean
          dobrar_short: boolean
          estrategia: string
          first_order_long_usd: number
          first_order_short_usd: number
          id: string
          portfolio_id: string
          posicao: string
          sl_usd: number | null
          symbol: string
          updated_at: string
        }
        Insert: {
          alavancagem?: number
          created_at?: string
          dobrar_long?: boolean
          dobrar_short?: boolean
          estrategia?: string
          first_order_long_usd?: number
          first_order_short_usd?: number
          id?: string
          portfolio_id: string
          posicao?: string
          sl_usd?: number | null
          symbol: string
          updated_at?: string
        }
        Update: {
          alavancagem?: number
          created_at?: string
          dobrar_long?: boolean
          dobrar_short?: boolean
          estrategia?: string
          first_order_long_usd?: number
          first_order_short_usd?: number
          id?: string
          portfolio_id?: string
          posicao?: string
          sl_usd?: number | null
          symbol?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "moedas_config_estrategia_fkey"
            columns: ["estrategia"]
            isOneToOne: false
            referencedRelation: "config_estrategias"
            referencedColumns: ["estrategia"]
          },
          {
            foreignKeyName: "moedas_config_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
      moedas_estado: {
        Row: {
          atr_cached_at: string | null
          atr_pct_cache: number | null
          ciclo_ativo: boolean
          ciclo_iniciado_em: string | null
          ciclo_origem: string | null
          ciclos: number
          erro: string | null
          first_order: boolean
          funding_last_at: string | null
          grade: Json | null
          id: string
          lado: string | null
          lado_hint: string
          last_tick_at: string | null
          lucro_moeda: number
          native_retry_motivo: string | null
          native_retry_streak: number
          next_order: boolean
          pausada: boolean
          pausada_desde: string | null
          portfolio_id: string
          preco_medio: number | null
          qtd_total: number | null
          reconcile_checked_at: string | null
          reconcile_drift_logged_at: string | null
          reconcile_drift_streak: number
          reconcile_note: string | null
          reconcile_status: string | null
          recuperacao_ativa: boolean
          so_usadas: number
          stale_alerted: boolean
          stops: number
          symbol: string
          trailing_alvo: number | null
          trailing_armed: boolean
          trailing_peak: number | null
        }
        Insert: {
          atr_cached_at?: string | null
          atr_pct_cache?: number | null
          ciclo_ativo?: boolean
          ciclo_iniciado_em?: string | null
          ciclo_origem?: string | null
          ciclos?: number
          erro?: string | null
          first_order?: boolean
          funding_last_at?: string | null
          grade?: Json | null
          id?: string
          lado?: string | null
          lado_hint?: string
          last_tick_at?: string | null
          lucro_moeda?: number
          native_retry_motivo?: string | null
          native_retry_streak?: number
          next_order?: boolean
          pausada?: boolean
          pausada_desde?: string | null
          portfolio_id: string
          preco_medio?: number | null
          qtd_total?: number | null
          reconcile_checked_at?: string | null
          reconcile_drift_logged_at?: string | null
          reconcile_drift_streak?: number
          reconcile_note?: string | null
          reconcile_status?: string | null
          recuperacao_ativa?: boolean
          so_usadas?: number
          stale_alerted?: boolean
          stops?: number
          symbol: string
          trailing_alvo?: number | null
          trailing_armed?: boolean
          trailing_peak?: number | null
        }
        Update: {
          atr_cached_at?: string | null
          atr_pct_cache?: number | null
          ciclo_ativo?: boolean
          ciclo_iniciado_em?: string | null
          ciclo_origem?: string | null
          ciclos?: number
          erro?: string | null
          first_order?: boolean
          funding_last_at?: string | null
          grade?: Json | null
          id?: string
          lado?: string | null
          lado_hint?: string
          last_tick_at?: string | null
          lucro_moeda?: number
          native_retry_motivo?: string | null
          native_retry_streak?: number
          next_order?: boolean
          pausada?: boolean
          pausada_desde?: string | null
          portfolio_id?: string
          preco_medio?: number | null
          qtd_total?: number | null
          reconcile_checked_at?: string | null
          reconcile_drift_logged_at?: string | null
          reconcile_drift_streak?: number
          reconcile_note?: string | null
          reconcile_status?: string | null
          recuperacao_ativa?: boolean
          so_usadas?: number
          stale_alerted?: boolean
          stops?: number
          symbol?: string
          trailing_alvo?: number | null
          trailing_armed?: boolean
          trailing_peak?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "moedas_estado_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
      ordens_log: {
        Row: {
          created_at: string
          dry_run: boolean
          id: string
          lado: string | null
          liquidity: string | null
          pnl_usd: number | null
          portfolio_id: string
          preco: number | null
          qtd: number | null
          symbol: string
          tipo: string
        }
        Insert: {
          created_at?: string
          dry_run?: boolean
          id?: string
          lado?: string | null
          liquidity?: string | null
          pnl_usd?: number | null
          portfolio_id: string
          preco?: number | null
          qtd?: number | null
          symbol: string
          tipo: string
        }
        Update: {
          created_at?: string
          dry_run?: boolean
          id?: string
          lado?: string | null
          liquidity?: string | null
          pnl_usd?: number | null
          portfolio_id?: string
          preco?: number | null
          qtd?: number | null
          symbol?: string
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "ordens_log_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
      portfolios: {
        Row: {
          archived_at: string | null
          ativo: boolean
          base_pct_override: number | null
          capital_usd: number
          created_at: string
          credential_id: string | null
          dia_atual: string
          dry_run: boolean
          equity_guard_cut_loss_usd: number | null
          equity_peak_usd: number | null
          exchange: string
          execucao_modo: string
          feed_ok_streak: number
          filtro_tendencia_ativo: boolean
          funding_aware: boolean
          hedge_imbalance_alerted_at: string | null
          hedge_imbalance_pct: number
          hedge_mode: boolean
          id: string
          is_lab: boolean
          kill_switch: boolean
          kill_switch_motivo: string | null
          last_auto_resume_at: string | null
          lucro_acumulado: number
          lucro_protegido_usd: number
          market_circuit_paused_at: string | null
          max_so_override: number | null
          mercado: string
          missing_price_streak: number
          modo: string
          nome: string
          parado: boolean
          pausado_ate: string | null
          perda_dia: number
          perda_maxima_dia_usd: number | null
          preset_key: string | null
          profit_guard_hit_at: string | null
          profit_guard_transfer_at_usd: number | null
          stop_loss_pct: number
          taxas_acumuladas_usd: number
          tick_lock_at: string | null
          tp_pct_override: number | null
          trailing_dd_pct: number
          user_id: string
          watchdog_tripped_at: string | null
        }
        Insert: {
          archived_at?: string | null
          ativo?: boolean
          base_pct_override?: number | null
          capital_usd: number
          created_at?: string
          credential_id?: string | null
          dia_atual?: string
          dry_run?: boolean
          equity_guard_cut_loss_usd?: number | null
          equity_peak_usd?: number | null
          exchange?: string
          execucao_modo?: string
          feed_ok_streak?: number
          filtro_tendencia_ativo?: boolean
          funding_aware?: boolean
          hedge_imbalance_alerted_at?: string | null
          hedge_imbalance_pct?: number
          hedge_mode?: boolean
          id?: string
          is_lab?: boolean
          kill_switch?: boolean
          kill_switch_motivo?: string | null
          last_auto_resume_at?: string | null
          lucro_acumulado?: number
          lucro_protegido_usd?: number
          market_circuit_paused_at?: string | null
          max_so_override?: number | null
          mercado?: string
          missing_price_streak?: number
          modo: string
          nome: string
          parado?: boolean
          pausado_ate?: string | null
          perda_dia?: number
          perda_maxima_dia_usd?: number | null
          preset_key?: string | null
          profit_guard_hit_at?: string | null
          profit_guard_transfer_at_usd?: number | null
          stop_loss_pct?: number
          taxas_acumuladas_usd?: number
          tick_lock_at?: string | null
          tp_pct_override?: number | null
          trailing_dd_pct?: number
          user_id: string
          watchdog_tripped_at?: string | null
        }
        Update: {
          archived_at?: string | null
          ativo?: boolean
          base_pct_override?: number | null
          capital_usd?: number
          created_at?: string
          credential_id?: string | null
          dia_atual?: string
          dry_run?: boolean
          equity_guard_cut_loss_usd?: number | null
          equity_peak_usd?: number | null
          exchange?: string
          execucao_modo?: string
          feed_ok_streak?: number
          filtro_tendencia_ativo?: boolean
          funding_aware?: boolean
          hedge_imbalance_alerted_at?: string | null
          hedge_imbalance_pct?: number
          hedge_mode?: boolean
          id?: string
          is_lab?: boolean
          kill_switch?: boolean
          kill_switch_motivo?: string | null
          last_auto_resume_at?: string | null
          lucro_acumulado?: number
          lucro_protegido_usd?: number
          market_circuit_paused_at?: string | null
          max_so_override?: number | null
          mercado?: string
          missing_price_streak?: number
          modo?: string
          nome?: string
          parado?: boolean
          pausado_ate?: string | null
          perda_dia?: number
          perda_maxima_dia_usd?: number | null
          preset_key?: string | null
          profit_guard_hit_at?: string | null
          profit_guard_transfer_at_usd?: number | null
          stop_loss_pct?: number
          taxas_acumuladas_usd?: number
          tick_lock_at?: string | null
          tp_pct_override?: number | null
          trailing_dd_pct?: number
          user_id?: string
          watchdog_tripped_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "portfolios_credential_id_fkey"
            columns: ["credential_id"]
            isOneToOne: false
            referencedRelation: "exchange_credentials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portfolios_modo_fkey"
            columns: ["modo"]
            isOneToOne: false
            referencedRelation: "config_modos"
            referencedColumns: ["modo"]
          },
          {
            foreignKeyName: "portfolios_preset_key_fkey"
            columns: ["preset_key"]
            isOneToOne: false
            referencedRelation: "presets"
            referencedColumns: ["key"]
          },
        ]
      }
      presets: {
        Row: {
          base_pct_override: number | null
          capital_usd: number
          coin_set_key: string
          descricao: string | null
          equity_guard_pct: number
          hedge_mode: boolean
          key: string
          label: string
          max_so_override: number | null
          modo: string
          ordem_ui: number
          perda_maxima_dia_pct: number
          profit_guard_pct: number
          stop_loss_pct: number
          tp_pct_override: number | null
        }
        Insert: {
          base_pct_override?: number | null
          capital_usd: number
          coin_set_key: string
          descricao?: string | null
          equity_guard_pct: number
          hedge_mode?: boolean
          key: string
          label: string
          max_so_override?: number | null
          modo: string
          ordem_ui?: number
          perda_maxima_dia_pct: number
          profit_guard_pct: number
          stop_loss_pct: number
          tp_pct_override?: number | null
        }
        Update: {
          base_pct_override?: number | null
          capital_usd?: number
          coin_set_key?: string
          descricao?: string | null
          equity_guard_pct?: number
          hedge_mode?: boolean
          key?: string
          label?: string
          max_so_override?: number | null
          modo?: string
          ordem_ui?: number
          perda_maxima_dia_pct?: number
          profit_guard_pct?: number
          stop_loss_pct?: number
          tp_pct_override?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "presets_coin_set_key_fkey"
            columns: ["coin_set_key"]
            isOneToOne: false
            referencedRelation: "coin_sets"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "presets_modo_fkey"
            columns: ["modo"]
            isOneToOne: false
            referencedRelation: "config_modos"
            referencedColumns: ["modo"]
          },
        ]
      }
      tick_snapshot: {
        Row: {
          ciclo_ativo: boolean | null
          decisao: string | null
          dist_sma_pct: number | null
          funding_rate: number | null
          portfolio_id: string
          price: number | null
          rsi: number | null
          sma168: number | null
          so_usadas: number | null
          symbol: string
          updated_at: string
        }
        Insert: {
          ciclo_ativo?: boolean | null
          decisao?: string | null
          dist_sma_pct?: number | null
          funding_rate?: number | null
          portfolio_id: string
          price?: number | null
          rsi?: number | null
          sma168?: number | null
          so_usadas?: number | null
          symbol: string
          updated_at?: string
        }
        Update: {
          ciclo_ativo?: boolean | null
          decisao?: string | null
          dist_sma_pct?: number | null
          funding_rate?: number | null
          portfolio_id?: string
          price?: number | null
          rsi?: number | null
          sma168?: number | null
          so_usadas?: number | null
          symbol?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tick_snapshot_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_portfolio_pnl_realized: {
        Row: {
          n_stops: number | null
          n_tps: number | null
          perdas_totais_usd: number | null
          pnl_realizado_usd: number | null
          portfolio_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ordens_log_portfolio_id_fkey"
            columns: ["portfolio_id"]
            isOneToOne: false
            referencedRelation: "portfolios"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      criar_portfolio_completo: {
        Args: {
          p_alavancagem: number
          p_capital: number
          p_credential_id: string
          p_dobrar_long: boolean
          p_dobrar_short: boolean
          p_estrategia: string
          p_execucao_modo: string
          p_filtro_tendencia: boolean
          p_first_long: number
          p_first_short: number
          p_hedge: boolean
          p_modo: string
          p_moedas: string[]
          p_nome: string
          p_stop_loss_pct: number
          p_user_id: string
        }
        Returns: string
      }
      delete_my_credential: { Args: { p_id: string }; Returns: boolean }
      engine_watchdog_check: { Args: never; Returns: undefined }
      list_my_credentials: {
        Args: never
        Returns: {
          api_key_masked: string
          created_at: string
          env: string
          exchange: string
          has_passphrase: boolean
          id: string
          label: string
          wallet_address_masked: string
        }[]
      }
      release_lock_portfolio: { Args: { p_id: string }; Returns: undefined }
      try_lock_portfolio: { Args: { p_id: string }; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
