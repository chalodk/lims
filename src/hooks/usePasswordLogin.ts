'use client'

import { useState, type FormEvent } from 'react'
import { getSupabaseClient } from '@/lib/supabase/singleton'
import { getAuthErrorMessage } from '@/lib/utils/authErrors'

export function usePasswordLogin() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')

  const supabase = getSupabaseClient()

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setIsLoading(true)
    setError('')

    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (signInError) {
        setError(getAuthErrorMessage(signInError))
        return
      }

      // El middleware resuelve el destino por rol en la recarga completa.
      window.location.replace('/dashboard')
    } catch (loginError) {
      console.error('Login error:', loginError)
      setError(getAuthErrorMessage(loginError))
    } finally {
      setIsLoading(false)
    }
  }

  return {
    email,
    setEmail,
    password,
    setPassword,
    isLoading,
    showPassword,
    setShowPassword,
    error,
    handleSubmit,
  }
}
