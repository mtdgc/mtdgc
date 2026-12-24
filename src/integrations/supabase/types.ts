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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      admin_audit_logs: {
        Row: {
          action: string
          actor_email: string | null
          actor_user_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          metadata: Json
          summary: string
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_user_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          metadata?: Json
          summary: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_user_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          metadata?: Json
          summary?: string
        }
        Relationships: []
      }
      categories: {
        Row: {
          created_at: string
          description: string
          id: string
          is_published: boolean
          name: string
          slug: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          description?: string
          id?: string
          is_published?: boolean
          name: string
          slug: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          is_published?: boolean
          name?: string
          slug?: string
          sort_order?: number
        }
        Relationships: []
      }
      order_disputes: {
        Row: {
          created_at: string
          dispute_type: string
          id: string
          opened_by_user_id: string | null
          order_id: string
          reason: string
          refund_amount: number | null
          refund_currency: string | null
          refund_reference: string | null
          resolution_note: string | null
          resolved_at: string | null
          resolved_by_user_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          dispute_type: string
          id?: string
          opened_by_user_id?: string | null
          order_id: string
          reason: string
          refund_amount?: number | null
          refund_currency?: string | null
          refund_reference?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          dispute_type?: string
          id?: string
          opened_by_user_id?: string | null
          order_id?: string
          reason?: string
          refund_amount?: number | null
          refund_currency?: string | null
          refund_reference?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_disputes_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          fields: Json
          id: string
          line_total_minor: number
          order_id: string
          product_id: string | null
          product_name: string
          quantity: number
          sku: string
          unit_price_minor: number
          variant_id: string | null
          variant_name: string
        }
        Insert: {
          created_at?: string
          fields?: Json
          id?: string
          line_total_minor: number
          order_id: string
          product_id?: string | null
          product_name: string
          quantity: number
          sku: string
          unit_price_minor: number
          variant_id?: string | null
          variant_name: string
        }
        Update: {
          created_at?: string
          fields?: Json
          id?: string
          line_total_minor?: number
          order_id?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          sku?: string
          unit_price_minor?: number
          variant_id?: string | null
          variant_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_lookup_attempts: {
        Row: {
          created_at: string
          id: string
          ip_hash: string
        }
        Insert: {
          created_at?: string
          id?: string
          ip_hash: string
        }
        Update: {
          created_at?: string
          id?: string
          ip_hash?: string
        }
        Relationships: []
      }
      order_status_events: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          order_id: string
          status: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          order_id: string
          status: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          order_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_status_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          access_token_hash: string | null
          created_at: string
          currency: string
          customer_details: Json
          discount_minor: number
          gift_note: string | null
          guest_email: string | null
          guest_phone: string | null
          id: string
          market_journey: string
          order_number: string
          recipient_contact: string | null
          recipient_name: string | null
          status: Database["public"]["Enums"]["order_status"]
          subtotal_minor: number
          total_minor: number
          updated_at: string
          user_id: string | null
          verification_hash: string
        }
        Insert: {
          access_token_hash?: string | null
          created_at?: string
          currency?: string
          customer_details?: Json
          discount_minor?: number
          gift_note?: string | null
          guest_email?: string | null
          guest_phone?: string | null
          id?: string
          market_journey?: string
          order_number: string
          recipient_contact?: string | null
          recipient_name?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_minor: number
          total_minor: number
          updated_at?: string
          user_id?: string | null
          verification_hash: string
        }
        Update: {
          access_token_hash?: string | null
          created_at?: string
          currency?: string
          customer_details?: Json
          discount_minor?: number
          gift_note?: string | null
          guest_email?: string | null
          guest_phone?: string | null
          id?: string
          market_journey?: string
          order_number?: string
          recipient_contact?: string | null
          recipient_name?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_minor?: number
          total_minor?: number
          updated_at?: string
          user_id?: string | null
          verification_hash?: string
        }
        Relationships: []
      }
      payment_proofs: {
        Row: {
          amount_minor: number
          created_at: string
          id: string
          order_id: string
          resubmit_requested: boolean
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          storage_path: string
          transaction_ref: string
        }
        Insert: {
          amount_minor: number
          created_at?: string
          id?: string
          order_id: string
          resubmit_requested?: boolean
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          storage_path: string
          transaction_ref: string
        }
        Update: {
          amount_minor?: number
          created_at?: string
          id?: string
          order_id?: string
          resubmit_requested?: boolean
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          storage_path?: string
          transaction_ref?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_proofs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_settings: {
        Row: {
          account_name: string | null
          account_number: string | null
          bank_name: string | null
          fonepay_enabled: boolean
          id: boolean
          instructions: string | null
          qr_image_path: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_name?: string | null
          account_number?: string | null
          bank_name?: string | null
          fonepay_enabled?: boolean
          id?: boolean
          instructions?: string | null
          qr_image_path?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_name?: string | null
          account_number?: string | null
          bank_name?: string | null
          fonepay_enabled?: boolean
          id?: boolean
          instructions?: string | null
          qr_image_path?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      product_variants: {
        Row: {
          currency: string
          id: string
          is_default: boolean
          name: string
          price_minor: number
          product_id: string
          sku: string
          sort_order: number
          status: Database["public"]["Enums"]["product_status"]
          stock_quantity: number | null
        }
        Insert: {
          currency?: string
          id?: string
          is_default?: boolean
          name: string
          price_minor: number
          product_id: string
          sku: string
          sort_order?: number
          status?: Database["public"]["Enums"]["product_status"]
          stock_quantity?: number | null
        }
        Update: {
          currency?: string
          id?: string
          is_default?: boolean
          name?: string
          price_minor?: number
          product_id?: string
          sku?: string
          sort_order?: number
          status?: Database["public"]["Enums"]["product_status"]
          stock_quantity?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          badges: string[]
          brand: string
          category_id: string | null
          created_at: string
          currency: string
          delivery_method: string
          delivery_time: string
          description: string
          featured_rank: number | null
          id: string
          image_url: string | null
          is_published: boolean
          name: string
          platform: string | null
          redemption_instructions: string | null
          refund_eligibility: string
          region: string
          requirements: Json
          seo_description: string
          seo_title: string
          slug: string
          status: Database["public"]["Enums"]["product_status"]
          summary: string
          tags: string[]
          updated_at: string
        }
        Insert: {
          badges?: string[]
          brand: string
          category_id?: string | null
          created_at?: string
          currency?: string
          delivery_method?: string
          delivery_time?: string
          description: string
          featured_rank?: number | null
          id?: string
          image_url?: string | null
          is_published?: boolean
          name: string
          platform?: string | null
          redemption_instructions?: string | null
          refund_eligibility?: string
          region?: string
          requirements?: Json
          seo_description: string
          seo_title: string
          slug: string
          status?: Database["public"]["Enums"]["product_status"]
          summary: string
          tags?: string[]
          updated_at?: string
        }
        Update: {
          badges?: string[]
          brand?: string
          category_id?: string | null
          created_at?: string
          currency?: string
          delivery_method?: string
          delivery_time?: string
          description?: string
          featured_rank?: number | null
          id?: string
          image_url?: string | null
          is_published?: boolean
          name?: string
          platform?: string | null
          redemption_instructions?: string | null
          refund_eligibility?: string
          region?: string
          requirements?: Json
          seo_description?: string
          seo_title?: string
          slug?: string
          status?: Database["public"]["Enums"]["product_status"]
          summary?: string
          tags?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          delivery_email: string | null
          display_name: string | null
          id: string
          phone: string | null
          preferences: Json
          updated_at: string
        }
        Insert: {
          created_at?: string
          delivery_email?: string | null
          display_name?: string | null
          id: string
          phone?: string | null
          preferences?: Json
          updated_at?: string
        }
        Update: {
          created_at?: string
          delivery_email?: string | null
          display_name?: string | null
          id?: string
          phone?: string | null
          preferences?: Json
          updated_at?: string
        }
        Relationships: []
      }
      reviews: {
        Row: {
          body: string
          created_at: string
          id: string
          is_approved: boolean
          is_verified_purchase: boolean
          product_id: string
          rating: number
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          is_approved?: boolean
          is_verified_purchase?: boolean
          product_id: string
          rating: number
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          is_approved?: boolean
          is_verified_purchase?: boolean
          product_id?: string
          rating?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviews_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          contact_channel: string | null
          created_at: string
          id: string
          lead_time_note: string | null
          name: string
          notes: string | null
          region_focus: string
          requires_customer_credentials: boolean
          settlement_currency: string
          status: string
          updated_at: string
        }
        Insert: {
          contact_channel?: string | null
          created_at?: string
          id?: string
          lead_time_note?: string | null
          name: string
          notes?: string | null
          region_focus?: string
          requires_customer_credentials?: boolean
          settlement_currency?: string
          status?: string
          updated_at?: string
        }
        Update: {
          contact_channel?: string | null
          created_at?: string
          id?: string
          lead_time_note?: string | null
          name?: string
          notes?: string | null
          region_focus?: string
          requires_customer_credentials?: boolean
          settlement_currency?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      support_tickets: {
        Row: {
          created_at: string
          description: string
          id: string
          issue_type: string
          order_number: string | null
          screenshot_path: string | null
          status: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          description: string
          id?: string
          issue_type: string
          order_number?: string | null
          screenshot_path?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          issue_type?: string
          order_number?: string | null
          screenshot_path?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      variant_unit_economics: {
        Row: {
          cost_amount: number
          cost_currency: string
          created_at: string
          fixed_fee_npr: number
          fx_buffer_pct: number
          fx_rate_to_npr: number
          id: string
          notes: string | null
          payment_fee_pct: number
          supplier_id: string | null
          supplier_sku: string | null
          updated_at: string
          variant_id: string
        }
        Insert: {
          cost_amount: number
          cost_currency?: string
          created_at?: string
          fixed_fee_npr?: number
          fx_buffer_pct?: number
          fx_rate_to_npr?: number
          id?: string
          notes?: string | null
          payment_fee_pct?: number
          supplier_id?: string | null
          supplier_sku?: string | null
          updated_at?: string
          variant_id: string
        }
        Update: {
          cost_amount?: number
          cost_currency?: string
          created_at?: string
          fixed_fee_npr?: number
          fx_buffer_pct?: number
          fx_rate_to_npr?: number
          id?: string
          notes?: string | null
          payment_fee_pct?: number
          supplier_id?: string | null
          supplier_sku?: string | null
          updated_at?: string
          variant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "variant_unit_economics_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "variant_unit_economics_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: true
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      wishlist_items: {
        Row: {
          created_at: string
          product_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          product_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wishlist_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "customer"
      order_status:
        | "pending"
        | "processing"
        | "paid"
        | "failed"
        | "cancelled"
        | "refunded"
        | "fulfilled"
        | "completed"
        | "pending_payment"
        | "payment_submitted"
        | "verified"
        | "rejected"
        | "delivered"
      product_status:
        | "available"
        | "low_stock"
        | "coming_soon"
        | "out_of_stock"
        | "temporarily_unavailable"
        | "archived"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "customer"],
      order_status: [
        "pending",
        "processing",
        "paid",
        "failed",
        "cancelled",
        "refunded",
        "fulfilled",
        "completed",
        "pending_payment",
        "payment_submitted",
        "verified",
        "rejected",
        "delivered",
      ],
      product_status: [
        "available",
        "low_stock",
        "coming_soon",
        "out_of_stock",
        "temporarily_unavailable",
        "archived",
      ],
    },
  },
} as const
