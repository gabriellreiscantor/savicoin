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
      moedas_estado: {
        Row: {
          ciclo_ativo: boolean
          ciclos: number
          erro: string | null
          first_order: boolean
          grade: Json | null
          id: string
          lado: string | null
          lucro_moeda: number
          next_order: boolean
          pausada: boolean
          portfolio_id: string
          preco_medio: number | null
          qtd_total: number | null
          so_usadas: number
          stops: number
          symbol: string
        }
        Insert: {
          ciclo_ativo?: boolean
          ciclos?: number
          erro?: string | null
          first_order?: boolean
          grade?: Json | null
          id?: string
          lado?: string | null
          lucro_moeda?: number
          next_order?: boolean
          pausada?: boolean
          portfolio_id: string
          preco_medio?: number | null
          qtd_total?: number | null
          so_usadas?: number
          stops?: number
          symbol: string
        }
        Update: {
          ciclo_ativo?: boolean
          ciclos?: number
          erro?: string | null
          first_order?: boolean
          grade?: Json | null
          id?: string
          lado?: string | null
          lucro_moeda?: number
          next_order?: boolean
          pausada?: boolean
          portfolio_id?: string
          preco_medio?: number | null
          qtd_total?: number | null
          so_usadas?: number
          stops?: number
          symbol?: string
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
          ativo: boolean
          capital_usd: number
          created_at: string
          dia_atual: string
          dry_run: boolean
          equity_guard_cut_loss_usd: number | null
          exchange: string
          id: string
          lucro_acumulado: number
          modo: string
          nome: string
          parado: boolean
          pausado_ate: string | null
          perda_dia: number
          perda_maxima_dia_usd: number | null
          profit_guard_transfer_at_usd: number | null
          stop_loss_pct: number
          user_id: string
        }
        Insert: {
          ativo?: boolean
          capital_usd: number
          created_at?: string
          dia_atual?: string
          dry_run?: boolean
          equity_guard_cut_loss_usd?: number | null
          exchange?: string
          id?: string
          lucro_acumulado?: number
          modo: string
          nome: string
          parado?: boolean
          pausado_ate?: string | null
          perda_dia?: number
          perda_maxima_dia_usd?: number | null
          profit_guard_transfer_at_usd?: number | null
          stop_loss_pct?: number
          user_id: string
        }
        Update: {
          ativo?: boolean
          capital_usd?: number
          created_at?: string
          dia_atual?: string
          dry_run?: boolean
          equity_guard_cut_loss_usd?: number | null
          exchange?: string
          id?: string
          lucro_acumulado?: number
          modo?: string
          nome?: string
          parado?: boolean
          pausado_ate?: string | null
          perda_dia?: number
          perda_maxima_dia_usd?: number | null
          profit_guard_transfer_at_usd?: number | null
          stop_loss_pct?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "portfolios_modo_fkey"
            columns: ["modo"]
            isOneToOne: false
            referencedRelation: "config_modos"
            referencedColumns: ["modo"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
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
