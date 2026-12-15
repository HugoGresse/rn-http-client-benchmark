import { useEffect, useState } from 'react'
import { StatusBar, StyleSheet, Text, View } from 'react-native'
import { pollConfig, runBench, SERVER } from './src/bench'

const POLL_MS = 1500

function App() {
    const [status, setStatus] = useState(`waiting for a run from ${SERVER}`)

    useEffect(() => {
        let isRunning = false
        const timer = setInterval(async () => {
            if (isRunning) {
                return
            }
            isRunning = true
            const config = await pollConfig()
            if (config) {
                setStatus(`run ${config.runId}`)
                await runBench(config, setStatus)
            }
            isRunning = false
        }, POLL_MS)
        return () => clearInterval(timer)
    }, [])

    return (
        <View style={styles.container}>
            <StatusBar barStyle="dark-content" />
            <Text style={styles.title}>RN HTTP client benchmark</Text>
            <Text testID="status" style={styles.status}>
                {status}
            </Text>
        </View>
    )
}

const styles = StyleSheet.create({
    container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
    title: { fontSize: 20, fontWeight: '600', marginBottom: 12 },
    status: { fontSize: 16, fontVariant: ['tabular-nums'] },
})

export default App
